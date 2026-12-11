import type { HealthResponse } from '@modelboard/shared';
import { Router } from 'express';

export const healthRouter = (): Router => {
  const router = Router();
  router.get('/health', (_req, res) => {
    const response: HealthResponse = { status: 'ok' };
    res.json(response);
  });
  return router;
};
