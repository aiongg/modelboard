import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { NotFoundError } from '@modelboard/core';
import { PeerRequest, peerApiPaths } from '@modelboard/shared';
import type { Express } from 'express';
import express from 'express';
import type { Logger } from 'pino';
import { ApiHttpError, errorHandler } from '../http/errors.ts';
import { parseWith } from '../http/validate.ts';
import { readBearer } from '../machines/link-protocol.ts';
import type { PeerRelay } from './relay.ts';

/**
 * A new secret for the peer api, written whole (mode 0600, in a 0700 folder) before the api
 * listens. Callers read the file for each call, so a restart's new secret needs no restart of
 * theirs.
 */
export const writePeerSecret = async (path: string): Promise<string> => {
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
 * The peer api (`peerApiPaths`): served on a unix socket of its own, never by the app browsers
 * and links reach. Every request carries the secret as a Bearer token.
 */
export const createPeerApi = (relay: PeerRelay, secret: string, logger: Logger): Express => {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, _res, next) => {
    next(
      matches(readBearer(req.get('authorization')), secret)
        ? undefined
        : new ApiHttpError('unauthenticated', 'Needs the peer api secret'),
    );
  });
  app.use(express.json({ limit: '256kb' }));
  app.post(peerApiPaths.request(), async (req, res) => {
    const result = await relay.handle(parseWith(PeerRequest, req.body));
    if ('accepted' in result) res.status(202).end();
    else res.json(result);
  });
  app.use((req, _res, next) => {
    next(new NotFoundError('route', req.path));
  });
  app.use(errorHandler(logger));
  return app;
};
