import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { NotFoundError } from '@modelboard/core';
import type { InternalMachinesResponse } from '@modelboard/shared';
import type { Express } from 'express';
import express from 'express';
import type { Logger } from 'pino';
import { ApiHttpError, errorHandler } from '../http/errors.ts';
import { isPlainPath, passThrough } from '../http/machines.ts';
import { readBearer } from '../machines/link-protocol.ts';
import type { MachineLinks } from '../machines/machine-links.ts';

/**
 * A new secret for the internal api, written whole (mode 0600, in a 0700 folder) before the api
 * listens. Callers read the file for each call, so a restart's new secret needs no restart of
 * theirs.
 */
export const writeInternalSecret = async (path: string): Promise<string> => {
  const secret = randomBytes(32).toString('base64url');
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${String(process.pid)}.tmp`;
  await writeFile(tmp, `${secret}\n`, { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, path);
  return secret;
};

const matches = (given: string | null, secret: string): boolean => {
  if (given === null) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * `GET /` lists the paired machines (name, mode, `allowAgents`, online): only the server reads
 * the registry. `/<id>/runner/<rest>` is `/api/runner/<rest>` on that machine, over its link.
 */
const internalMachines =
  (machines: MachineLinks): express.RequestHandler =>
  (req, res, next) => {
    const url = req.url;
    if (url === '/' || url.startsWith('/?')) {
      machines.registry
        .list()
        .then((list) => {
          const body: InternalMachinesResponse = {
            machines: list.map((m) => ({
              id: m.id,
              name: m.name,
              mode: m.mode,
              allowAgents: m.allowAgents,
              online: machines.isOnline(m.id),
            })),
          };
          res.json(body);
        })
        .catch(next);
      return;
    }
    const slash = url.indexOf('/', 1);
    const id = slash === -1 ? '' : url.slice(1, slash);
    const rest = slash === -1 ? '' : url.slice(slash);
    const q = rest.indexOf('?');
    const runner = rest.startsWith('/runner/') && isPlainPath(q === -1 ? rest : rest.slice(0, q));
    machines.registry
      .get(id)
      .then((machine) => {
        if (!machine) throw new NotFoundError('machine', id);
        if (!runner) throw new NotFoundError('route', req.originalUrl);
        passThrough(machines, machine, `/api${rest}`, req, res, next);
      })
      .catch(next);
  };

/**
 * The internal api (`internalApiPaths`) for this computer's agent host: served on a unix socket
 * of its own, never by the app browsers and links reach. Every request carries the secret as a
 * Bearer token.
 */
export const createInternalApi = (
  secret: string,
  logger: Logger,
  machines: MachineLinks,
): Express => {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, _res, next) => {
    next(
      matches(readBearer(req.get('authorization')), secret)
        ? undefined
        : new ApiHttpError('unauthenticated', 'Needs the internal api secret'),
    );
  });
  // Bodies and responses pass over the link as they are: no body parser.
  app.use('/internal/machines', internalMachines(machines));
  app.use((req, _res, next) => {
    next(new NotFoundError('route', req.path));
  });
  app.use(errorHandler(logger));
  return app;
};
