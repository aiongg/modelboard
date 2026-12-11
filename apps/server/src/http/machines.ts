import type { ClientRequest, IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { NotFoundError } from '@modelboard/core';
import type { ListMachinesResponse } from '@modelboard/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Machine, MachineDirectory } from '../machines/machines-file.ts';
import { ApiHttpError } from './errors.ts';

/** How long a machine may take to answer the list's probe. */
const PROBE_TIMEOUT_MS = 3_000;
/** How long a passed-through request may wait for the machine's response headers. */
const RESPONSE_TIMEOUT_MS = 60_000;

const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
];
/** The browser's credentials stay here; the machine gets its token instead. */
const DROP_REQUEST = new Set([
  ...HOP_BY_HOP,
  'host',
  'cookie',
  'authorization',
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
]);
const DROP_RESPONSE = new Set([...HOP_BY_HOP, 'set-cookie']);
/** First path segments under a machine that are not passed through. */
const NOT_PASSED = new Set(['auth', 'machines']);

const copyHeaders = (from: IncomingHttpHeaders, drop: ReadonlySet<string>): OutgoingHttpHeaders => {
  const listed = new Set((from.connection ?? '').split(',').map((h) => h.trim().toLowerCase()));
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(from)) {
    if (value !== undefined && !drop.has(name) && !listed.has(name)) out[name] = value;
  }
  return out;
};

const openUpstream = (
  machine: Machine,
  method: string,
  path: string,
  headers: OutgoingHttpHeaders,
): ClientRequest => {
  const { target } = machine;
  const withAuth = { ...headers, authorization: `Bearer ${machine.token}` };
  if (target.kind === 'socket') {
    return httpRequest({
      socketPath: target.socketPath,
      method,
      path,
      headers: { ...withAuth, host: 'localhost' },
    });
  }
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  return send({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port,
    method,
    path,
    headers: withAuth,
  });
};

/** Answers whether the machine takes an authenticated request right now. */
const probe = (machine: Machine): Promise<boolean> =>
  new Promise((resolve) => {
    let upstream: ClientRequest;
    try {
      upstream = openUpstream(machine, 'GET', '/api/meta', { accept: 'application/json' });
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      upstream.destroy();
    }, PROBE_TIMEOUT_MS);
    upstream.on('response', (res) => {
      clearTimeout(timer);
      res.resume();
      resolve(res.statusCode === 200);
    });
    upstream.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
    upstream.end();
  });

/**
 * `/<rest>?<query>` → `/api/<rest>?<query>`, or null when it would leave the machine's api:
 * dot or empty segments, backslashes, or an excluded first segment.
 */
export const upstreamPath = (url: string): string | null => {
  const q = url.indexOf('?');
  const path = q === -1 ? url : url.slice(0, q);
  const segments = path.split('/').slice(1);
  if (segments.length === 0 || path.includes('\\')) return null;
  for (const [i, segment] of segments.entries()) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return null;
    }
    // A trailing slash is fine; any other empty segment is not.
    if (decoded === '' && i !== segments.length - 1) return null;
    if (decoded === '.' || decoded === '..' || decoded.includes('\\')) return null;
    if (i === 0 && (decoded === '' || NOT_PASSED.has(decoded.toLowerCase()))) return null;
  }
  return `/api${url}`;
};

const unavailable = (machine: Machine, reason: string): ApiHttpError =>
  new ApiHttpError('machine_unavailable', `${machine.name} ${reason}`);

/** Passes the request through as it comes: body and response are streamed, never buffered. */
const passThrough = (
  machine: Machine,
  path: string,
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  let upstream: ClientRequest;
  try {
    upstream = openUpstream(machine, req.method, path, copyHeaders(req.headers, DROP_REQUEST));
  } catch {
    next(new ApiHttpError('validation_failed', 'Malformed request path'));
    return;
  }
  let failed = false;
  const fail = (reason: string): void => {
    if (failed) return;
    failed = true;
    upstream.destroy();
    if (res.headersSent) res.destroy();
    else next(unavailable(machine, reason));
  };
  // Counts from the last part of the body: a slow upload may take longer than the limit.
  const timer = setTimeout(() => {
    fail('did not answer in time');
  }, RESPONSE_TIMEOUT_MS);
  req.on('data', () => {
    timer.refresh();
  });

  upstream.on('error', () => {
    clearTimeout(timer);
    fail('cannot be reached');
  });
  upstream.on('response', (up) => {
    clearTimeout(timer);
    // A 401 from the machine is about the token, not the browser's session.
    if (up.statusCode === 401) {
      up.resume();
      fail('refused the machine token');
      return;
    }
    res.status(up.statusCode ?? 502);
    for (const [name, value] of Object.entries(copyHeaders(up.headers, DROP_RESPONSE))) {
      if (value !== undefined) res.setHeader(name, value);
    }
    // Sends the headers now: an event stream has no body until its first event.
    res.flushHeaders();
    up.pipe(res);
    up.on('close', () => {
      if (!up.complete) res.destroy();
    });
  });
  // The browser went away: stop the machine's work on it, e.g. an event stream.
  res.on('close', () => {
    clearTimeout(timer);
    if (!res.writableFinished) upstream.destroy();
  });
  req.on('error', () => {
    upstream.destroy();
  });
  req.pipe(upstream);
};

/**
 * Mounted at `/api/machines`, ahead of the body parser and compression, so bodies and event
 * streams pass through untouched. `GET /` lists the machines; `/<id>/<rest>` passes through.
 */
export const machinesHandler =
  (directory: MachineDirectory): RequestHandler =>
  (req, res, next) => {
    const url = req.url;
    if (url === '/' || url.startsWith('/?')) {
      if (req.method !== 'GET') {
        next(new NotFoundError('route', req.originalUrl));
        return;
      }
      directory
        .list()
        .then(async (machines) => {
          const online = await Promise.all(machines.map(probe));
          const body: ListMachinesResponse = {
            machines: machines.map((m, i) => ({ id: m.id, name: m.name, online: !!online[i] })),
          };
          res.json(body);
        })
        .catch(next);
      return;
    }
    const slash = url.indexOf('/', 1);
    const id = url.slice(1, slash === -1 ? undefined : slash);
    const path = slash === -1 ? null : upstreamPath(url.slice(slash));
    directory
      .list()
      .then((machines) => {
        const machine = machines.find((m) => m.id === id);
        if (!machine) throw new NotFoundError('machine', id);
        if (path === null) throw new NotFoundError('route', req.originalUrl);
        passThrough(machine, path, req, res, next);
      })
      .catch(next);
  };
