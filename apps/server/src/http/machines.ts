import type { ClientHttp2Stream } from 'node:http2';
import { NotFoundError } from '@modelboard/core';
import type { ListMachinesResponse } from '@modelboard/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { endToEndHeaders } from '../machines/link-protocol.ts';
import type { MachineLinks } from '../machines/machine-links.ts';
import { requireJsonForMutations } from './auth.ts';
import { ApiHttpError } from './errors.ts';

/** How long a passed-through request may wait for the machine's response headers. */
const RESPONSE_TIMEOUT_MS = 60_000;

/** The browser's credentials and the proxy's view of it stay here. */
const DROP_REQUEST = new Set([
  'host',
  'cookie',
  'authorization',
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
]);
const DROP_RESPONSE = new Set(['set-cookie']);
/** First path segments under a machine that are not passed through. */
const NOT_PASSED = new Set(['auth', 'machines', 'hub', 'link', 'pairing-codes']);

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

const unavailable = (name: string, reason: string): ApiHttpError =>
  new ApiHttpError('machine_unavailable', `${name} ${reason}`);

/** Passes the request through as it comes: body and response are streamed, never buffered. */
const passThrough = (
  links: MachineLinks,
  machine: { id: string; name: string },
  path: string,
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  let upstream: ClientHttp2Stream | null;
  try {
    upstream = links.request(machine.id, {
      ...endToEndHeaders(req.headers, DROP_REQUEST),
      ':method': req.method,
      ':path': path,
    });
  } catch {
    next(new ApiHttpError('validation_failed', 'Malformed request'));
    return;
  }
  if (!upstream) {
    next(unavailable(machine.name, 'is offline'));
    return;
  }
  const stream = upstream;
  stream.on('error', () => undefined);
  let failed = false;
  const fail = (reason: string): void => {
    if (failed) return;
    failed = true;
    stream.close();
    if (res.headersSent) res.destroy();
    else next(unavailable(machine.name, reason));
  };
  // Counts from the last part of the body: a slow upload may take longer than the limit.
  const timer = setTimeout(() => {
    fail('did not answer in time');
  }, RESPONSE_TIMEOUT_MS);
  req.on('data', () => {
    timer.refresh();
  });

  let ended = false;
  stream.on('end', () => {
    ended = true;
  });
  stream.on('close', () => {
    clearTimeout(timer);
    if (!ended) fail('dropped the request');
  });
  stream.on('response', (headers) => {
    clearTimeout(timer);
    const status = headers[':status'] ?? 502;
    // A 401 from the machine would read as the browser's session ending here.
    if (status === 401) {
      fail('refused the request');
      return;
    }
    res.status(status);
    for (const [name, value] of Object.entries(endToEndHeaders(headers, DROP_RESPONSE))) {
      if (value !== undefined) res.setHeader(name, value);
    }
    // Sends the headers now: an event stream has no body until its first event.
    res.flushHeaders();
    stream.pipe(res);
  });
  // The browser went away: stop the machine's work on it, e.g. an event stream.
  res.on('close', () => {
    clearTimeout(timer);
    if (!res.writableFinished) stream.close();
  });
  req.on('error', () => {
    stream.close();
  });
  req.pipe(stream);
};

/**
 * Mounted at `/api/machines`, ahead of the body parser and compression, so bodies and event
 * streams pass through untouched. `GET /` lists the machines, `DELETE /<id>` removes one, and
 * `/<id>/<rest>` passes through to it.
 */
export const machinesHandler =
  (links: MachineLinks): RequestHandler =>
  (req, res, next) => {
    const url = req.url;
    if (url === '/' || url.startsWith('/?')) {
      if (req.method !== 'GET') {
        next(new NotFoundError('route', req.originalUrl));
        return;
      }
      links.registry
        .list()
        .then((machines) => {
          const body: ListMachinesResponse = {
            machines: machines.map(({ id, name }) => {
              const release = links.release(id);
              return {
                id,
                name,
                online: links.isOnline(id),
                ...(release !== undefined && { release }),
              };
            }),
          };
          res.json(body);
        })
        .catch(next);
      return;
    }
    const q = url.indexOf('?');
    const slash = url.indexOf('/', 1);
    if (slash === -1 || (q !== -1 && q < slash)) {
      const id = url.slice(1, q === -1 ? undefined : q);
      if (req.method !== 'DELETE') {
        next(new NotFoundError('route', req.originalUrl));
        return;
      }
      requireJsonForMutations(req, res, (err?: unknown) => {
        if (err) {
          next(err);
          return;
        }
        // Removing a machine that is already gone succeeds.
        links
          .remove(id)
          .then(() => res.status(204).end())
          .catch(next);
      });
      return;
    }
    const id = url.slice(1, slash);
    const path = upstreamPath(url.slice(slash));
    links.registry
      .get(id)
      .then((machine) => {
        if (!machine) throw new NotFoundError('machine', id);
        if (path === null) throw new NotFoundError('route', req.originalUrl);
        passThrough(links, machine, path, req, res, next);
      })
      .catch(next);
  };
