import type { GithubUseCases } from '@modelboard/core';
import { GithubItemsQuery } from '@modelboard/shared';
import type { GithubItemsResponse } from '@modelboard/shared';
import { Router } from 'express';
import { parseWith } from '../validate.ts';

export const githubRouter = (github: GithubUseCases): Router => {
  const router = Router();

  // GitHub failures come back as `{ ok: false, message }` with status 200; the window shows them.
  router.get('/items', async (req, res) => {
    const query = parseWith(GithubItemsQuery, req.query);
    const response: GithubItemsResponse = await github.items(query.repo, query.numbers);
    res.json(response);
  });

  return router;
};
