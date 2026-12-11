import type { DiffUseCases } from '@modelboard/core';
import { DiffFileQuery, DiffQuery, WorkspaceId } from '@modelboard/shared';
import { Router } from 'express';
import { parseWith } from '../validate.ts';

/**
 * Git diffs of a workspace folder, mounted at `/workspaces/:workspaceId/diff`. Git failures
 * the user can act on come back as `{ ok: false }` with status 200; the window shows them.
 */
export const diffRouter = (diff: DiffUseCases): Router => {
  const router = Router({ mergeParams: true });

  const workspaceOf = (params: unknown): WorkspaceId =>
    parseWith(WorkspaceId, (params as { workspaceId?: unknown }).workspaceId);

  router.get('/branches', async (req, res) => {
    res.set('Cache-Control', 'no-store').json(await diff.branches(workspaceOf(req.params)));
  });

  router.get('/files', async (req, res) => {
    const query = parseWith(DiffQuery, req.query);
    const range = { base: query.base ?? null, head: query.head ?? null };
    res.set('Cache-Control', 'no-store').json(await diff.files(workspaceOf(req.params), range));
  });

  router.get('/file', async (req, res) => {
    const query = parseWith(DiffFileQuery, req.query);
    const range = { base: query.base ?? null, head: query.head ?? null };
    res
      .set('Cache-Control', 'no-store')
      .json(await diff.file(workspaceOf(req.params), range, query.path));
  });

  return router;
};
