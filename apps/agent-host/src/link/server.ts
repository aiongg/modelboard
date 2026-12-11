import { chmodSync, mkdirSync, unlinkSync } from 'node:fs';
import { createConnection } from 'node:net';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { dirname } from 'node:path';
import { ConflictError, InvalidInputError, NotFoundError } from '@modelboard/core';
import {
  AgentId,
  API_ERROR_STATUS,
  InternalMessageInput,
  InternalPermissionInput,
  PermissionRequestId,
  SSE_HEARTBEAT_MS,
} from '@modelboard/shared';
import type {
  ApiErrorBody,
  ApiErrorCode,
  InternalHealthResponse,
  ListModelsResponse,
  ModelOption,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import type { HostEventBus } from './event-bus.ts';

const BODY_LIMIT_BYTES = 1024 * 1024;
/** sun_path holds 108 bytes on Linux, including the terminating NUL. */
const SOCKET_PATH_MAX = 107;

/** What the internal link asks of the session manager. */
export interface LinkCommands {
  sendMessage: (agentId: AgentId, input: InternalMessageInput) => Promise<void>;
  interrupt: (agentId: AgentId) => Promise<void>;
  decidePermission: (
    agentId: AgentId,
    requestId: PermissionRequestId,
    decision: 'allow' | 'deny',
    message?: string,
  ) => boolean;
  reloadConfig: (agentId: AgentId) => Promise<void>;
  stop: (agentId: AgentId) => Promise<void>;
}

export interface LinkServerDeps {
  commands: LinkCommands;
  models: () => Promise<ModelOption[]>;
  bus: HostEventBus;
  logger: Logger;
  heartbeatMs?: number;
}

class LinkError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
};

const sendError = (res: ServerResponse, code: ApiErrorCode, message: string, details?: unknown) => {
  const body: ApiErrorBody = {
    error: { code, message, ...(details !== undefined && { details }) },
  };
  sendJson(res, API_ERROR_STATUS[code], body);
};

const accepted = (res: ServerResponse): void => {
  res.writeHead(202).end();
};

const readJson = async (req: IncomingMessage): Promise<unknown> => {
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

const parse = <S extends z.ZodType>(schema: S, value: unknown): z.output<S> => {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new LinkError('validation_failed', 'Invalid request', result.error.issues);
  }
  return result.data;
};

const AGENT_ROUTE = /^\/internal\/agents\/([^/]+)\/(messages|interrupt|config|stop)$/;
const PERMISSION_ROUTE = /^\/internal\/agents\/([^/]+)\/permissions\/([^/]+)$/;

/**
 * The internal link's HTTP server (routes in design §7). Only the api calls it, over a unix
 * socket that only the owner can open.
 */
export interface LinkServer {
  server: Server;
  /** Ends every open event stream, so the server can close. */
  endStreams: () => void;
}

export const createLinkServer = (deps: LinkServerDeps): LinkServer => {
  const { commands, bus, logger } = deps;
  const heartbeatMs = deps.heartbeatMs ?? SSE_HEARTBEAT_MS;
  const streams = new Set<ServerResponse>();

  const openEvents = (req: IncomingMessage, res: ServerResponse): void => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    const unsubscribe = bus.subscribe((event) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    });
    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, heartbeatMs);
    streams.add(res);
    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      streams.delete(res);
    });
  };

  const route = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = new URL(req.url ?? '/', 'http://agent-host').pathname;
    const method = req.method ?? 'GET';
    if (method === 'GET' && path === '/internal/health') {
      const body: InternalHealthResponse = { status: 'ok' };
      sendJson(res, 200, body);
      return;
    }
    if (method === 'GET' && path === '/internal/models') {
      const body: ListModelsResponse = { models: await deps.models() };
      sendJson(res, 200, body);
      return;
    }
    if (method === 'GET' && path === '/internal/events') {
      openEvents(req, res);
      return;
    }
    const permission = PERMISSION_ROUTE.exec(path);
    if (method === 'POST' && permission) {
      const agentId = parse(AgentId, permission[1]);
      const requestId = parse(PermissionRequestId, decodeURIComponent(permission[2] ?? ''));
      const input = parse(InternalPermissionInput, await readJson(req));
      if (!commands.decidePermission(agentId, requestId, input.decision, input.message)) {
        throw new NotFoundError('permission request', requestId);
      }
      accepted(res);
      return;
    }
    const agentRoute = AGENT_ROUTE.exec(path);
    if (method === 'POST' && agentRoute) {
      const agentId = parse(AgentId, agentRoute[1]);
      switch (agentRoute[2]) {
        case 'messages':
          await commands.sendMessage(agentId, parse(InternalMessageInput, await readJson(req)));
          break;
        case 'interrupt':
          await commands.interrupt(agentId);
          break;
        case 'config':
          await commands.reloadConfig(agentId);
          break;
        default:
          await commands.stop(agentId);
      }
      accepted(res);
      return;
    }
    throw new LinkError('not_found', `No route for ${method} ${path}`);
  };

  const server = createServer((req, res) => {
    route(req, res).catch((err: unknown) => {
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
        logger.error({ err, method: req.method, url: req.url }, 'link request failed');
        sendError(res, 'internal', 'Internal error');
      }
    });
  });
  return {
    server,
    endStreams: () => {
      for (const res of streams) res.end();
    },
  };
};

/** True when something accepts connections on the socket. */
const socketInUse = (path: string): Promise<boolean> =>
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
 * behind by a host that died. Refuses to start when another host is listening.
 */
export const listenOnSocket = async (server: Server, path: string): Promise<void> => {
  if (Buffer.byteLength(path) > SOCKET_PATH_MAX) {
    throw new Error(`Socket path longer than ${String(SOCKET_PATH_MAX)} bytes: ${path}`);
  }
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  if (await socketInUse(path)) throw new Error(`Another agent host is listening on ${path}`);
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
