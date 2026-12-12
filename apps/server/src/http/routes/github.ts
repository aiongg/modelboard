import type { GithubUseCases } from '@modelboard/core';
import {
  GithubDetailQuery,
  GithubDiffFileQuery,
  GithubDiffQuery,
  GithubItemsQuery,
  WorkspaceId,
} from '@modelboard/shared';
import type {
  GithubDetailResponse,
  GithubDiffFileResponse,
  GithubDiffResponse,
  GithubItemsResponse,
} from '@modelboard/shared';
import { Router } from 'express';
import { parseWith } from '../validate.ts';

/** Mounted at `/workspaces/:workspaceId/github`: `gh` runs in that workspace's folder. */
export const githubRouter = (github: GithubUseCases): Router => {
  const router = Router({ mergeParams: true });

  const workspaceIdOf = (params: unknown): WorkspaceId =>
    parseWith(WorkspaceId, (params as Record<string, unknown>)['workspaceId']);

  // GitHub failures come back as `{ ok: false, message }` with status 200; the window shows them.
  router.get('/items', async (req, res) => {
    const workspaceId = workspaceIdOf(req.params);
    const query = parseWith(GithubItemsQuery, req.query);
    const response: GithubItemsResponse = await github.items(
      workspaceId,
      query.repo,
      query.numbers,
    );
    res.json(response);
  });

  router.get('/detail', async (req, res) => {
    const workspaceId = workspaceIdOf(req.params);
    const query = parseWith(GithubDetailQuery, req.query);
    const response: GithubDetailResponse = await github.detail(
      workspaceId,
      query.repo,
      query.number,
    );
    res.json(response);
  });

  router.get('/diff', async (req, res) => {
    const workspaceId = workspaceIdOf(req.params);
    const query = parseWith(GithubDiffQuery, req.query);
    const response: GithubDiffResponse = await github.diff(
      workspaceId,
      query.repo,
      query.number,
      query.base ?? null,
    );
    res.set('Cache-Control', 'no-store').json(response);
  });

  router.get('/diff/file', async (req, res) => {
    const workspaceId = workspaceIdOf(req.params);
    const query = parseWith(GithubDiffFileQuery, req.query);
    const response: GithubDiffFileResponse = await github.diffFile(
      workspaceId,
      query.repo,
      query.number,
      query.base ?? null,
      query.path,
    );
    res.set('Cache-Control', 'no-store').json(response);
  });

  return router;
};
