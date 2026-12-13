import type { DiffUseCases } from '@modelboard/core';
import { DiffFileQuery, DiffQuery, ProjectId } from '@modelboard/shared';
import { Router } from 'express';
import { parseWith } from '../validate.ts';

/**
 * Git diffs of a project folder, mounted at `/projects/:projectId/diff`. Git failures
 * the user can act on come back as `{ ok: false }` with status 200; the window shows them.
 */
export const diffRouter = (diff: DiffUseCases): Router => {
  const router = Router({ mergeParams: true });

  const projectOf = (params: unknown): ProjectId =>
    parseWith(ProjectId, (params as { projectId?: unknown }).projectId);

  router.get('/branches', async (req, res) => {
    res.set('Cache-Control', 'no-store').json(await diff.branches(projectOf(req.params)));
  });

  router.get('/files', async (req, res) => {
    const query = parseWith(DiffQuery, req.query);
    const range = { base: query.base ?? null, head: query.head ?? null };
    res.set('Cache-Control', 'no-store').json(await diff.files(projectOf(req.params), range));
  });

  router.get('/file', async (req, res) => {
    const query = parseWith(DiffFileQuery, req.query);
    const range = { base: query.base ?? null, head: query.head ?? null };
    res
      .set('Cache-Control', 'no-store')
      .json(await diff.file(projectOf(req.params), range, query.path));
  });

  return router;
};
