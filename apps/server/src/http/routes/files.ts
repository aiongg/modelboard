import type { FileUseCases } from '@modelboard/core';
import type {
  AllFilesResponse,
  FileContent,
  FileStat,
  ListFilesResponse,
  SearchFilesResponse,
} from '@modelboard/shared';
import { FilePathQuery, FileRawQuery, SearchFilesQuery, ProjectId } from '@modelboard/shared';
import { Router } from 'express';
import type { RequestHandler } from 'express';
import { parseWith } from '../validate.ts';

/** `attachment` with the file's base name, as UTF-8 and as an ASCII fallback. */
const attachment = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const ascii = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
};

/**
 * Read-only access to the files of a project folder, mounted at
 * `/projects/:projectId/files`. Every path stays inside the folder after resolving symlinks.
 */
const proceed: RequestHandler = (_req, _res, next) => {
  next();
};

export const filesRouter = (files: FileUseCases, remote: RequestHandler = proceed): Router => {
  const router = Router({ mergeParams: true });

  const target = (params: unknown, query: unknown): [ProjectId, string] => [
    parseWith(ProjectId, (params as { projectId?: unknown }).projectId),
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

  /** Every file path of the project, for quick open. */
  router.get('/all', async (req, res) => {
    const response: AllFilesResponse = await files.all(
      parseWith(ProjectId, (req.params as { projectId?: unknown }).projectId),
    );
    res.set('Cache-Control', 'no-store').json(response);
  });

  /** Lines of the project's files holding a text; the search stops when the client leaves. */
  router.get('/search', async (req, res) => {
    const projectId = parseWith(ProjectId, (req.params as { projectId?: unknown }).projectId);
    const query = parseWith(SearchFilesQuery, req.query);
    const abort = new AbortController();
    const onClose = (): void => {
      if (!res.writableFinished) abort.abort();
    };
    res.on('close', onClose);
    try {
      const response: SearchFilesResponse = await files.search(
        projectId,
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

  /**
   * An image's or PDF's bytes, or with `download=1` any file's as an attachment; a machine's
   * project is forwarded to the machine.
   */
  router.get('/raw', remote, async (req, res, next) => {
    const projectId = parseWith(ProjectId, (req.params as { projectId?: unknown }).projectId);
    const query = parseWith(FileRawQuery, req.query);
    const download = query.download === '1';
    const { realPath, type } = await files.raw(projectId, query.path, download);
    res.type(type);
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
    if (download) res.set('Content-Disposition', attachment(query.path));
    // An SVG opened on its own must not run scripts in the app's origin. PDF viewers need
    // their plugin, which a sandbox would block.
    if (type === 'image/svg+xml') {
      res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    } else {
      res.removeHeader('Content-Security-Policy');
    }
    // Project folders and their files may sit under dot folders.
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
