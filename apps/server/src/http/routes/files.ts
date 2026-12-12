import type { FileUseCases } from '@modelboard/core';
import type {
  AllFilesResponse,
  FileContent,
  FileStat,
  ListFilesResponse,
  SearchFilesResponse,
} from '@modelboard/shared';
import { FilePathQuery, SearchFilesQuery, WorkspaceId } from '@modelboard/shared';
import { Router } from 'express';
import { parseWith } from '../validate.ts';

/**
 * Read-only access to the files of a workspace folder, mounted at
 * `/workspaces/:workspaceId/files`. Every path stays inside the folder after resolving symlinks.
 */
export const filesRouter = (files: FileUseCases): Router => {
  const router = Router({ mergeParams: true });

  const target = (params: unknown, query: unknown): [WorkspaceId, string] => [
    parseWith(WorkspaceId, (params as { workspaceId?: unknown }).workspaceId),
    parseWith(FilePathQuery, query).path,
  ];

  router.get('/stat', async (req, res) => {
    const response: FileStat = await files.stat(...target(req.params, req.query));
    res.set('Cache-Control', 'no-store').json(response);
  });

  router.get('/list', async (req, res) => {
    const response: ListFilesResponse = {
      entries: await files.list(...target(req.params, req.query)),
    };
    res.set('Cache-Control', 'no-store').json(response);
  });

  /** Every file path of the workspace, for quick open. */
  router.get('/all', async (req, res) => {
    const response: AllFilesResponse = await files.all(
      parseWith(WorkspaceId, (req.params as { workspaceId?: unknown }).workspaceId),
    );
    res.set('Cache-Control', 'no-store').json(response);
  });

  /** Lines of the workspace's files holding a text; the search stops when the client leaves. */
  router.get('/search', async (req, res) => {
    const workspaceId = parseWith(
      WorkspaceId,
      (req.params as { workspaceId?: unknown }).workspaceId,
    );
    const query = parseWith(SearchFilesQuery, req.query);
    const abort = new AbortController();
    const onClose = (): void => {
      if (!res.writableFinished) abort.abort();
    };
    res.on('close', onClose);
    try {
      const response: SearchFilesResponse = await files.search(
        workspaceId,
        query.q,
        query.case,
        abort.signal,
      );
      res.set('Cache-Control', 'no-store').json(response);
    } catch (err) {
      if (abort.signal.aborted) return;
      throw err;
    } finally {
      res.off('close', onClose);
    }
  });

  router.get('/content', async (req, res) => {
    const response: FileContent = await files.read(...target(req.params, req.query));
    res.set('Cache-Control', 'no-store').json(response);
  });

  /** An image's or PDF's bytes. */
  router.get('/raw', async (req, res, next) => {
    const { realPath, type } = await files.raw(...target(req.params, req.query));
    res.type(type);
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
    // An SVG opened on its own must not run scripts in the app's origin. PDF viewers need
    // their plugin, which a sandbox would block.
    if (type === 'image/svg+xml') {
      res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    } else {
      res.removeHeader('Content-Security-Policy');
    }
    // Workspace folders and their files may sit under dot folders.
    res.sendFile(
      realPath,
      { dotfiles: 'allow', cacheControl: false, lastModified: true },
      (err) => {
        if (err && !res.headersSent) next(err);
      },
    );
  });

  return router;
};
