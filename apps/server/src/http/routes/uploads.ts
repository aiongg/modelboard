import type { FileUseCases } from '@modelboard/core';
import type { UploadResponse } from '@modelboard/shared';
import { UPLOAD_MAX_BYTES, UploadId, UploadQuery, ProjectId } from '@modelboard/shared';
import express, { Router } from 'express';
import type { RequestHandler } from 'express';
import { ApiHttpError } from '../errors.ts';
import { parseWith } from '../validate.ts';

/**
 * Files the user gives agents, mounted at `/projects/:projectId/uploads`. The body is the
 * raw file; the client names the upload, so a retry stores nothing twice.
 */
const proceed: RequestHandler = (_req, _res, next) => {
  next();
};

export const uploadsRouter = (files: FileUseCases, remote: RequestHandler = proceed): Router => {
  const router = Router({ mergeParams: true });

  router.put(
    '/:uploadId',
    // A machine's project: the body goes on to the machine unread.
    remote,
    express.raw({ type: 'application/octet-stream', limit: UPLOAD_MAX_BYTES }),
    async (req, res) => {
      const params = req.params as { projectId?: unknown; uploadId?: unknown };
      const body: unknown = req.body;
      // The raw parser leaves bodyless requests alone: an empty file.
      const raw = req.headers['content-type']?.startsWith('application/octet-stream') === true;
      if (!raw)
        throw new ApiHttpError('validation_failed', 'Send the file as application/octet-stream');
      const data = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
      const path = await files.upload(
        parseWith(ProjectId, params.projectId),
        parseWith(UploadId, params.uploadId),
        parseWith(UploadQuery, req.query).name,
        data,
      );
      const response: UploadResponse = { path };
      res.json(response);
    },
  );

  return router;
};
