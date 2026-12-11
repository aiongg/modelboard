import type { GithubUseCases } from '@modelboard/core';
import { GithubItemsQuery, WorkspaceId } from '@modelboard/shared';
import type { GithubItemsResponse } from '@modelboard/shared';
import { Router } from 'express';
import { parseWith } from '../validate.ts';

/** Mounted at `/workspaces/:workspaceId/github`: `gh` runs in that workspace's folder. */
export const githubRouter = (github: GithubUseCases): Router => {
  const router = Router({ mergeParams: true });

  // GitHub failures come back as `{ ok: false, message }` with status 200; the window shows them.
  router.get('/items', async (req, res) => {
    const workspaceId = parseWith(
      WorkspaceId,
      (req.params as Record<string, unknown>)['workspaceId'],
    );
    const query = parseWith(GithubItemsQuery, req.query);
    const response: GithubItemsResponse = await github.items(
      workspaceId,
      query.repo,
      query.numbers,
    );
    res.json(response);
  });

  return router;
};
