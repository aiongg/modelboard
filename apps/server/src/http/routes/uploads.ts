import type { FileUseCases } from '@modelboard/core';
import type { UploadResponse } from '@modelboard/shared';
import { UPLOAD_MAX_BYTES, UploadId, UploadQuery, WorkspaceId } from '@modelboard/shared';
import express, { Router } from 'express';
import { ApiHttpError } from '../errors.ts';
import { parseWith } from '../validate.ts';

/**
 * Files the user gives agents, mounted at `/workspaces/:workspaceId/uploads`. The body is the
 * raw file; the client names the upload, so a retry stores nothing twice.
 */
export const uploadsRouter = (files: FileUseCases): Router => {
  const router = Router({ mergeParams: true });

  router.put(
    '/:uploadId',
    express.raw({ type: 'application/octet-stream', limit: UPLOAD_MAX_BYTES }),
    async (req, res) => {
      const params = req.params as { workspaceId?: unknown; uploadId?: unknown };
      const body: unknown = req.body;
      // The raw parser leaves bodyless requests alone: an empty file.
      const raw = req.headers['content-type']?.startsWith('application/octet-stream') === true;
      if (!raw)
        throw new ApiHttpError('validation_failed', 'Send the file as application/octet-stream');
      const data = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
      const path = await files.upload(
        parseWith(WorkspaceId, params.workspaceId),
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
