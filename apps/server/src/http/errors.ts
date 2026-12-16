import {
  InvalidInputError,
  NotFoundError,
  ConflictError,
  PathNotAllowedError,
  UnavailableError,
} from '@modelboard/core';
import { API_ERROR_STATUS } from '@modelboard/shared';
import type { ApiErrorBody, ApiErrorCode } from '@modelboard/shared';
import type { ErrorRequestHandler, Response } from 'express';
import type { Logger } from 'pino';
import { HostUnavailableError, MachineUnavailableError } from '../agent-host/client.ts';
import { RequestValidationError } from './validate.ts';

/** An error that maps straight to an api error code. */
export class ApiHttpError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ApiHttpError';
  }
}

const send = (res: Response, code: ApiErrorCode, message: string, details?: unknown): void => {
  const body: ApiErrorBody = {
    error: { code, message, ...(details !== undefined && { details }) },
  };
  res.status(API_ERROR_STATUS[code]).json(body);
};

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
    if (err instanceof ApiHttpError) {
      send(res, err.code, err.message);
    } else if (err instanceof RequestValidationError) {
      send(res, 'validation_failed', err.message, err.issues);
    } else if (err instanceof InvalidInputError) {
      send(res, 'validation_failed', err.message);
    } else if (err instanceof PathNotAllowedError) {
      send(res, 'forbidden', err.message);
    } else if (err instanceof NotFoundError) {
      send(res, 'not_found', err.message);
    } else if (err instanceof ConflictError) {
      send(res, 'conflict', err.message);
    } else if (err instanceof UnavailableError) {
      send(res, 'unavailable', err.message);
    } else if (err instanceof MachineUnavailableError) {
      send(res, 'machine_unavailable', err.message);
    } else if (err instanceof HostUnavailableError) {
      send(res, 'host_unavailable', err.message);
    } else if (bodyParserErrorType(err) === 'entity.parse.failed') {
      send(res, 'validation_failed', 'Malformed JSON body');
    } else if (bodyParserErrorType(err) === 'entity.too.large') {
      res
        .status(413)
        .json({ error: { code: 'validation_failed', message: 'Request body too large' } });
    } else {
      logger.error({ err, method: req.method, url: req.originalUrl }, 'unhandled error');
      send(res, 'internal', 'Internal server error');
    }
  };
