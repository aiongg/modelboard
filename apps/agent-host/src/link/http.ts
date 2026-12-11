import { chmodSync, mkdirSync, unlinkSync } from 'node:fs';
import { createConnection } from 'node:net';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { dirname } from 'node:path';
import { ConflictError, InvalidInputError, NotFoundError } from '@modelboard/core';
import { API_ERROR_STATUS } from '@modelboard/shared';
import type { ApiErrorBody, ApiErrorCode } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';

/** HTTP over unix sockets, shared by the host's link server and the worker's socket server. */

const BODY_LIMIT_BYTES = 1024 * 1024;
/** sun_path holds 108 bytes on Linux and 104 on macOS, including the terminating NUL. */
const SOCKET_PATH_MAX = process.platform === 'darwin' ? 103 : 107;

export class LinkError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
};

export const sendError = (
  res: ServerResponse,
  code: ApiErrorCode,
  message: string,
  details?: unknown,
) => {
  const body: ApiErrorBody = {
    error: { code, message, ...(details !== undefined && { details }) },
  };
  sendJson(res, API_ERROR_STATUS[code], body);
};

export const accepted = (res: ServerResponse): void => {
  res.writeHead(202).end();
};

export const readJson = async (req: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > BODY_LIMIT_BYTES) throw new LinkError('validation_failed', 'Body too large');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new LinkError('validation_failed', 'Malformed JSON body');
  }
};

export const parse = <S extends z.ZodType>(schema: S, value: unknown): z.output<S> => {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new LinkError('validation_failed', 'Invalid request', result.error.issues);
  }
  return result.data;
};

/** Answers a failed request with the error body the api maps back to an error. */
export const sendFailure = (
  req: IncomingMessage,
  res: ServerResponse,
  err: unknown,
  logger: Logger,
): void => {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (err instanceof LinkError) sendError(res, err.code, err.message, err.details);
  else if (err instanceof NotFoundError) {
    sendError(res, 'not_found', err.message, { entity: err.entity, id: err.id });
  } else if (err instanceof ConflictError) sendError(res, 'conflict', err.message);
  else if (err instanceof InvalidInputError) sendError(res, 'validation_failed', err.message);
  else {
    logger.error({ err, method: req.method, url: req.url }, 'socket request failed');
    sendError(res, 'internal', 'Internal error');
  }
};

/** True when something accepts connections on the socket. */
export const socketInUse = (path: string): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = createConnection(path);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });

/**
 * Listens on a unix socket in a directory only the owner can enter, replacing a socket left
 * behind by a process that died. Refuses to start when another process is listening.
 */
export const listenOnSocket = async (server: Server, path: string): Promise<void> => {
  if (Buffer.byteLength(path) > SOCKET_PATH_MAX) {
    throw new Error(`Socket path longer than ${String(SOCKET_PATH_MAX)} bytes: ${path}`);
  }
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  if (await socketInUse(path)) throw new Error(`Another process is listening on ${path}`);
  try {
    unlinkSync(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => {
      server.off('error', reject);
      resolve();
    });
  });
  chmodSync(path, 0o600);
};
