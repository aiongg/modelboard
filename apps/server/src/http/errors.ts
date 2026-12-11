import type { ApiErrorBody } from '@modelboard/shared';
import type { ErrorRequestHandler } from 'express';
import type { Logger } from 'pino';
import { ConflictError, NotFoundError } from '../domain/errors.ts';
import { RequestValidationError } from './validate.ts';

const body = (
  code: ApiErrorBody['error']['code'],
  message: string,
  details?: unknown,
): ApiErrorBody => ({
  error: { code, message, ...(details !== undefined && { details }) },
});

const bodyParserErrorType = (err: unknown): string | undefined =>
  typeof err === 'object' && err !== null && 'type' in err && typeof err.type === 'string'
    ? err.type
    : undefined;

export const errorHandler =
  (logger: Logger): ErrorRequestHandler =>
  (err: unknown, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof RequestValidationError) {
      res.status(400).json(body('validation_failed', err.message, err.issues));
    } else if (err instanceof NotFoundError) {
      res.status(404).json(body('not_found', err.message));
    } else if (err instanceof ConflictError) {
      res.status(409).json(body('conflict', err.message));
    } else if (bodyParserErrorType(err) === 'entity.parse.failed') {
      res.status(400).json(body('validation_failed', 'Malformed JSON body'));
    } else if (bodyParserErrorType(err) === 'entity.too.large') {
      res.status(413).json(body('validation_failed', 'Request body too large'));
    } else {
      logger.error({ err, method: req.method, url: req.originalUrl }, 'unhandled error');
      res.status(500).json(body('internal', 'Internal server error'));
    }
  };
