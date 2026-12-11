import type { HealthResponse, MetaResponse } from '@modelboard/shared';
import type { RequestHandler } from 'express';
import { Router } from 'express';

/** Public, for liveness checks. */
export const healthHandler: RequestHandler = (_req, res) => {
  const response: HealthResponse = { status: 'ok' };
  res.json(response);
};

export const metaRouter = (meta: MetaResponse): Router => {
  const router = Router();
  router.get('/meta', (_req, res) => {
    res.json(meta);
  });
  return router;
};
