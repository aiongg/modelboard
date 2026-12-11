import { readFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import type {
  CreatePairingCodeResponse,
  HubLinkStatus,
  PairMachineResponse,
} from '@modelboard/shared';
import { ConnectHubInput, PairingCode, PairMachineInput } from '@modelboard/shared';
import type { Request } from 'express';
import { Router } from 'express';
import { AddressThrottle } from '../auth/throttle.ts';
import type { HubLink } from '../machines/hub-link.ts';
import { PairingError } from '../machines/hub-link-file.ts';
import { InvalidHubUrlError, PAIRING_CODE_HEADER, readBearer } from '../machines/link-protocol.ts';
import type { MachineRegistry } from '../machines/registry.ts';
import type { PairingCodes } from '../machines/pairing-codes.ts';
import { ApiHttpError } from './errors.ts';
import { parseWith } from './validate.ts';

/** What a hub serves to machines it installs or updates. */
export interface InstallFiles {
  /** scripts/install.sh of the release this hub runs. */
  script: string;
  /** source.tar.gz of that release; null when it runs from a checkout. */
  sourceArchive: string | null;
}

/** Stands for the hub's own address in scripts/install.sh. */
const HUB_PLACEHOLDER = '__MODELBOARD_HUB__';
/** An origin that is safe inside the script's single quotes. */
const SAFE_ORIGIN = /^https?:\/\/[A-Za-z0-9.:[\]-]+$/;

/** The address the request reached this hub at, or null when it is not one to give out. */
const requestOrigin = (req: Request): string | null => {
  const host = req.get('host');
  if (host === undefined) return null;
  try {
    const { origin } = new URL(`${req.protocol}://${host}`);
    return SAFE_ORIGIN.test(origin) ? origin : null;
  } catch {
    return null;
  }
};

/**
 * Mounted at `/link`, public: what a machine needs before it has a session.
 * - `POST /pair`: a machine trades a pairing code for its credential. Codes are single use, so a
 *   repeat of a request that succeeded fails; the machine then needs a new code.
 * - `GET /install.sh`: the installer, with this hub's address filled in.
 * - `GET /source.tar.gz`: the source of the running release, for a pairing code (not used up)
 *   or a paired machine's credential.
 */
export const pairRouter = (
  codes: PairingCodes,
  registry: MachineRegistry,
  install: InstallFiles,
  now: () => number = Date.now,
): Router => {
  // Codes are random enough that guessing is hopeless; this keeps anyone from trying hard.
  // req.ip is the client's address as the loopback reverse proxy reports it (trust proxy).
  const throttle = new AddressThrottle(now);
  const router = Router();
  router.post('/pair', async (req, res) => {
    const { code, name } = parseWith(PairMachineInput, req.body);
    throttle.check(req.ip);
    if (!codes.take(code)) {
      throttle.fail(req.ip);
      throw new ApiHttpError('unauthenticated', 'Unknown, used or expired pairing code');
    }
    throttle.succeed(req.ip);
    const { machine, credential } = await registry.add(name, new Date(now()));
    const body: PairMachineResponse = { machineId: machine.id, credential };
    res.status(201).json(body);
  });
  router.get('/install.sh', async (req, res) => {
    const script = await readFile(install.script, 'utf8');
    const origin = requestOrigin(req);
    res
      .type('text/plain')
      .set('cache-control', 'no-store')
      .send(origin === null ? script : script.replace(HUB_PLACEHOLDER, origin));
  });
  router.get('/source.tar.gz', async (req, res, next) => {
    // A paired machine's credential opens it whatever others try; only guesses wait.
    const credential = readBearer(req.get('authorization'));
    if (credential === null || (await registry.findByCredential(credential)) === undefined) {
      throttle.check(req.ip);
      const code = PairingCode.safeParse(req.get(PAIRING_CODE_HEADER) ?? '');
      if (credential !== null || !code.success || !codes.isOpen(code.data)) {
        throttle.fail(req.ip);
        throw new ApiHttpError('unauthenticated', 'Needs a pairing code or a machine credential');
      }
      throttle.succeed(req.ip);
    }
    if (install.sourceArchive === null) {
      throw new ApiHttpError('not_found', 'This hub runs from a checkout and has no release');
    }
    const archive = install.sourceArchive;
    res.set('cache-control', 'no-store');
    res.type('application/gzip');
    // `root` keeps `send` from refusing the dot folders on the way (releases are under ~/.local).
    res.sendFile(basename(archive), { root: dirname(archive) }, (err) => {
      if (err) next(new ApiHttpError('not_found', 'This release has no source archive'));
    });
  });
  return router;
};

/** `POST /` (mounted at `/pairing-codes`): a code for pairing one more machine. */
export const pairingCodesRouter = (codes: PairingCodes): Router => {
  const router = Router();
  router.post('/', (_req, res) => {
    const { code, expiresAt } = codes.create();
    const body: CreatePairingCodeResponse = { code, expiresAt: expiresAt.toISOString() };
    res.status(201).json(body);
  });
  return router;
};

/** Mounted at `/hub`: this instance's link to a hub, as a machine. */
export const hubLinkRouter = (hubLink: HubLink): Router => {
  const router = Router();
  router.get('/', (_req, res) => {
    const body: HubLinkStatus = hubLink.status();
    res.json(body);
  });
  router.put('/', async (req, res) => {
    const { url, code, name } = parseWith(ConnectHubInput, req.body);
    let body: HubLinkStatus;
    try {
      body = await hubLink.connect(url, code, name);
    } catch (err) {
      // Not 401: the browser would take that for its own session ending.
      if (err instanceof PairingError) {
        throw new ApiHttpError(
          err.reason === 'refused' ? 'validation_failed' : 'unavailable',
          err.message,
        );
      }
      if (err instanceof InvalidHubUrlError)
        throw new ApiHttpError('validation_failed', err.message);
      throw err;
    }
    res.json(body);
  });
  router.delete('/', async (_req, res) => {
    await hubLink.disconnect();
    res.status(204).end();
  });
  return router;
};
