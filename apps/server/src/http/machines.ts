import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';
import type { ClientHttp2Stream } from 'node:http2';
import { NotFoundError } from '@modelboard/core';
import type { ProjectRepository } from '@modelboard/core';
import { ProjectId, UpdateMachineInput } from '@modelboard/shared';
import type { ListMachinesResponse, MachineSummary } from '@modelboard/shared';
import express from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { endToEndHeaders } from '../machines/link-protocol.ts';
import type { MachineLinks } from '../machines/machine-links.ts';
import type { MachineMoves } from '../machines/move.ts';
import type { PairedMachine } from '../machines/registry.ts';
import { requireJsonForMutations } from './auth.ts';
import { ApiHttpError } from './errors.ts';
import { parseWith } from './validate.ts';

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
/**
 * The machine's responses reach the browser under the hub's origin and with its session: they
 * set no cookies, clear no site data, and keep the hub's content security and CORS policies.
 */
const DROP_RESPONSE = new Set([
  'set-cookie',
  'clear-site-data',
  'content-security-policy',
  'content-security-policy-report-only',
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-allow-headers',
  'access-control-allow-methods',
  'access-control-allow-private-network',
  'access-control-expose-headers',
  'access-control-max-age',
]);
/**
 * Media types a browser never runs script from (with `nosniff`): data, event streams, and what
 * the web app shows from a machine in img, embed and iframe elements. SVG is not among them.
 */
const PASSIVE_TYPE =
  /^(?:application\/(?:json|[\w.-]+\+json|x-ndjson|octet-stream|pdf|gzip|zip)|text\/(?:event-stream|plain)|image\/(?!svg)[\w.+-]+|(?:audio|video|font)\/[\w.+-]+)$/;
/** The machine's own CSP for an SVG, which the files route sends. */
const SANDBOX_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/**
 * The headers of a machine's response as the hub sends them on; an undefined value removes the
 * hub's own header. Anything that could run as a document in the hub's origin (HTML, SVG, XML,
 * scripts, an unknown or missing type) gets a sandbox and is downloaded rather than shown. A
 * PDF goes without CSP, as the machine's files route sends it: the browser's PDF viewer needs
 * its plugin, which the hub's policy would block.
 */
export const passedResponseHeaders = (headers: IncomingHttpHeaders): OutgoingHttpHeaders => {
  const out = endToEndHeaders(headers, DROP_RESPONSE);
  out['x-content-type-options'] = 'nosniff';
  const contentType = out['content-type'];
  const type = (typeof contentType === 'string' ? contentType : '')
    .replace(/;.*$/s, '')
    .trim()
    .toLowerCase();
  if (!PASSIVE_TYPE.test(type)) {
    out['content-security-policy'] = SANDBOX_CSP;
    out['content-disposition'] = 'attachment';
  } else if (type === 'application/pdf') {
    // Undefined: the hub's own header is removed.
    out['content-security-policy'] = undefined;
  }
  return out;
};
/** First path segments under a machine that are not passed through. */
/** `peer` is for the hub's own server, which reaches it over the link directly. */
const NOT_PASSED = new Set(['auth', 'machines', 'hub', 'link', 'pairing-codes', 'peer']);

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

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** While a machine's data moves to this hub, writes for it wait in the browser. */
const refuseWhileMoving = (machine: PairedMachine, method: string): void => {
  if (machine.mode === 'moving' && !READS.has(method)) {
    throw new ApiHttpError(
      'machine_moving',
      `${machine.name} is moving its data to this hub; this is sent once it is done`,
    );
  }
};

/** Passes the request through as it comes: body and response are streamed, never buffered. */
export const passThrough = (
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
    const passed = passedResponseHeaders(headers);
    for (const [name, value] of Object.entries(passed)) {
      if (value === undefined) res.removeHeader(name);
      else res.setHeader(name, value);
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

const json: RequestHandler = express.json({ limit: '4kb' });

const summary = (
  links: MachineLinks,
  moves: MachineMoves,
  machine: PairedMachine,
): MachineSummary => {
  const release = links.release(machine.id);
  const move = moves.state(machine.id);
  return {
    id: machine.id,
    name: machine.name,
    online: links.isOnline(machine.id),
    ...(release !== undefined && { release }),
    allowAgents: machine.allowAgents,
    mode: machine.mode,
    ...(move !== undefined && { move }),
  };
};

const MOVE_ROUTE = /^\/([^/?]+)\/move(\/preview)?(?:\?|$)/;

/**
 * Mounted at `/api/machines`, ahead of the body parser and compression, so bodies and event
 * streams pass through untouched. `GET /` lists the machines, `DELETE /<id>` removes one,
 * `PATCH /<id>` renames one or changes whether its agents may reach agents here,
 * `GET /<id>/move/preview` and `POST /<id>/move` preview and start the move of its data here,
 * and `/<id>/<rest>` passes through to it.
 */
export const machinesHandler =
  (links: MachineLinks, moves: MachineMoves): RequestHandler =>
  (req, res, next) => {
    const url = req.url;
    const move = MOVE_ROUTE.exec(url);
    if (move?.[1] !== undefined) {
      const id = decodeURIComponent(move[1]);
      if (move[2] !== undefined && req.method === 'GET') {
        moves
          .preview(id)
          .then((preview) => res.set('Cache-Control', 'no-store').json(preview))
          .catch(next);
        return;
      }
      if (move[2] === undefined && req.method === 'POST') {
        requireJsonForMutations(req, res, (err?: unknown) => {
          if (err) {
            next(err);
            return;
          }
          moves
            .start(id)
            .then(async () => {
              const machine = await links.registry.get(id);
              if (!machine) throw new NotFoundError('machine', id);
              res.status(202).json(summary(links, moves, machine));
            })
            .catch(next);
        });
        return;
      }
    }
    if (url === '/' || url.startsWith('/?')) {
      if (req.method !== 'GET') {
        next(new NotFoundError('route', req.originalUrl));
        return;
      }
      links.registry
        .list()
        .then((machines) => {
          const body: ListMachinesResponse = {
            machines: machines.map((machine) => summary(links, moves, machine)),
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
      if (req.method !== 'DELETE' && req.method !== 'PATCH') {
        next(new NotFoundError('route', req.originalUrl));
        return;
      }
      requireJsonForMutations(req, res, (err?: unknown) => {
        if (err) {
          next(err);
          return;
        }
        if (req.method === 'PATCH') {
          // This handler sits ahead of the body parser, so the body is read here.
          json(req, res, (parseErr?: unknown) => {
            if (parseErr) {
              next(parseErr);
              return;
            }
            Promise.resolve()
              .then(() => {
                const { name, allowAgents } = parseWith(UpdateMachineInput, req.body);
                return links.registry.update(id, {
                  ...(name !== undefined && { name }),
                  ...(allowAgents !== undefined && { allowAgents }),
                });
              })
              .then((updated) => {
                if (!updated) throw new NotFoundError('machine', id);
                res.json(summary(links, moves, updated));
              })
              .catch(next);
          });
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
        // A machine in runner mode keeps its data here: a device still addressing it gets an
        // error it retries, and keeps its queued writes until it reloads and uses this hub.
        if (machine.mode === 'runner') {
          throw new ApiHttpError(
            'machine_moving',
            `${machine.name} keeps its data on this hub now; reload to reach it here`,
          );
        }
        refuseWhileMoving(machine, req.method);
        passThrough(links, machine, path, req, res, next);
      })
      .catch(next);
  };

/** Sends a request on to a runner route of a machine, as `passThrough` does. */
export type RunnerForward = (
  machineId: string,
  path: string,
  req: Request,
  res: Response,
  next: NextFunction,
) => void;

export const runnerForward =
  (links: MachineLinks): RunnerForward =>
  (machineId, path, req, res, next) => {
    links.registry
      .get(machineId)
      .then((machine) => {
        if (!machine) throw new NotFoundError('machine', machineId);
        refuseWhileMoving(machine, req.method);
        passThrough(links, machine, path, req, res, next);
      })
      .catch(next);
  };

/**
 * For routes that answer for this computer and, with `?machine=<id>`, for a paired machine: that
 * request goes to the machine's route of the same path under `/api/runner`, without the
 * `machine` parameter. Mounted ahead of the body parser, like `machinesHandler`.
 */
export const machineQueryHandler =
  (forward: RunnerForward): RequestHandler =>
  (req, res, next) => {
    const url = req.originalUrl;
    const q = url.indexOf('?');
    const query = new URLSearchParams(q === -1 ? '' : url.slice(q + 1));
    const machine = query.get('machine');
    if (machine === null) {
      next();
      return;
    }
    query.delete('machine');
    const path = upstreamPath(q === -1 ? url.slice('/api'.length) : url.slice('/api'.length, q));
    if (path === null) {
      next(new NotFoundError('route', req.originalUrl));
      return;
    }
    const rest = query.toString();
    forward(
      machine,
      `/api/runner${path.slice('/api'.length)}${rest ? `?${rest}` : ''}`,
      req,
      res,
      next,
    );
  };

/**
 * For a route under `/projects/:projectId`: a project of a paired machine goes to the machine's
 * route of the same path, `/api/runner/projects/<id>/<segment><rest of the url>`.
 */
export const remoteProjectHandler =
  (
    projects: Pick<ProjectRepository, 'findById'>,
    forward: RunnerForward,
    segment: string,
  ): RequestHandler =>
  (req, res, next) => {
    const params = req.params as { projectId?: string };
    Promise.resolve()
      .then(async () => {
        const id = parseWith(ProjectId, params.projectId);
        const project = await projects.findById(id);
        if (!project?.machineId) {
          next();
          return;
        }
        forward(
          project.machineId,
          `/api/runner/projects/${id}/${segment}${req.url}`,
          req,
          res,
          next,
        );
      })
      .catch(next);
  };
