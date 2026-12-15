import type { SecretUseCases } from '@modelboard/core';
import type { SecretListResponse } from '@modelboard/shared';
import { SetSecretInput } from '@modelboard/shared';
import { Router } from 'express';
import { z } from 'zod';
import { parseWith } from '../validate.ts';

/** Mounted at /api/secrets. Responses carry metadata only, never a value. */
export const secretsRouter = (secrets: SecretUseCases): Router => {
  const router = Router();

  router.get('/', async (_req, res) => {
    const response: SecretListResponse = { secrets: await secrets.list() };
    res.json(response);
  });

  router.put('/:id', async (req, res) => {
    await secrets.set(parseWith(z.uuid(), req.params['id']), parseWith(SetSecretInput, req.body));
    res.status(204).end();
  });

  router.delete('/:id', async (req, res) => {
    await secrets.remove(parseWith(z.uuid(), req.params['id']));
    res.status(204).end();
  });

  return router;
};
