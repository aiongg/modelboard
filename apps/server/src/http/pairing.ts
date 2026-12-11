import type {
  CreatePairingCodeResponse,
  HubLinkStatus,
  PairMachineResponse,
} from '@modelboard/shared';
import { ConnectHubInput, PairMachineInput } from '@modelboard/shared';
import { Router } from 'express';
import { FailureThrottle } from '../auth/throttle.ts';
import type { HubLink } from '../machines/hub-link.ts';
import { PairingError } from '../machines/hub-link-file.ts';
import { InvalidHubUrlError } from '../machines/link-protocol.ts';
import type { MachineRegistry } from '../machines/registry.ts';
import type { PairingCodes } from '../machines/pairing-codes.ts';
import { ApiHttpError } from './errors.ts';
import { parseWith } from './validate.ts';

/**
 * `POST /pair` (mounted at `/link`, public): a machine trades a pairing code for its credential. Codes are
 * single use, so a repeat of a request that succeeded fails; the machine then needs a new code.
 */
export const pairRouter = (
  codes: PairingCodes,
  registry: MachineRegistry,
  now: () => number = Date.now,
): Router => {
  // Codes are random enough that guessing is hopeless; this keeps anyone from trying hard.
  const throttle = new FailureThrottle(now);
  const router = Router();
  router.post('/pair', async (req, res) => {
    const { code, name } = parseWith(PairMachineInput, req.body);
    throttle.check();
    if (!codes.take(code)) {
      throttle.fail();
      throw new ApiHttpError('unauthenticated', 'Unknown, used or expired pairing code');
    }
    throttle.succeed();
    const { machine, credential } = await registry.add(name, new Date(now()));
    const body: PairMachineResponse = { machineId: machine.id, credential };
    res.status(201).json(body);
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
