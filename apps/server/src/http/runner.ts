import { request } from 'node:http';
import { isAbsolute, resolve, sep } from 'node:path';
import {
  fromWire,
  InvalidInputError,
  IO_METHODS,
  IO_PATH_SCOPE,
  ioPathArg,
  NotFoundError,
  PathNotAllowedError,
  toWire,
  writeMachineAgent,
  writeMachineProject,
} from '@modelboard/core';
import type {
  AccountUseCases,
  Clock,
  FileUseCases,
  HistoryUseCases,
  IoPortName,
  IoPorts,
  OutboxRepository,
  ProjectRepository,
  ProjectUseCases,
  TransactionRunner,
} from '@modelboard/core';
import { OutboxAckInput, RunnerLaunchInput, RunnerProjectInput } from '@modelboard/shared';
import type { ListModelsResponse } from '@modelboard/shared';
import { Router } from 'express';
import { z } from 'zod';
import type { AgentHostClient } from '../agent-host/client.ts';
import type { LinkedRequests } from '../machines/hub-link.ts';
import { ApiHttpError } from './errors.ts';
import { claudeAccountsRouter } from './routes/claude-accounts.ts';
import { commandsRouter } from './routes/commands.ts';
import { filesRouter } from './routes/files.ts';
import { historyRouter } from './routes/history.ts';
import { uploadsRouter } from './routes/uploads.ts';
import { parseWith } from './validate.ts';

/** How often the live tail looks for ops written by other processes. */
const WATCH_MS = 100;
const BATCH = 200;

export interface RunnerRouterOptions {
  watchMs?: number;
}

/** What the config push writes with, and what the I/O routes read: this computer's folders. */
export interface RunnerStore {
  tx: TransactionRunner;
  clock: Clock;
  projects: ProjectRepository;
  /** The ports of this computer, served over the link. */
  io: IoPorts;
}

/** What the hub asks of this machine besides the outbox, the host and its rows. */
export interface RunnerServices {
  files: FileUseCases;
  projects: ProjectUseCases;
  history: HistoryUseCases;
  accounts: AccountUseCases;
  host: AgentHostClient;
}

const IoCallInput = z.object({ args: z.array(z.unknown()).max(8) });

const isPort = (name: string): name is IoPortName => Object.hasOwn(IO_METHODS, name);

const within = (root: string, path: string): boolean =>
  path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

/**
 * Mounted at `/api/runner`: what the hub's host calls on a machine over its link, never a browser.
 * `GET /outbox?after=<seq>` stays open and writes each op as a line of JSON as soon as it is
 * committed; `POST /outbox/ack {upTo}` deletes what the hub applied.
 */
export const runnerRouter = (
  outbox: OutboxRepository,
  linked: LinkedRequests,
  hostSocketPath: string,
  { tx, clock, projects, io }: RunnerStore,
  services: RunnerServices,
  { watchMs = WATCH_MS }: RunnerRouterOptions = {},
): Router => {
  const router = Router();
  router.use((req, _res, next) => {
    next(
      linked.has(req)
        ? undefined
        : new ApiHttpError('forbidden', 'Open only to the hub of this machine'),
    );
  });

  // The hub's host drives this machine's host: the request goes on to the host's socket as it
  // is, and the response streams back. When the link closes, so does this response, which
  // closes the request to the host and, for a worker's event stream, the host's to the worker:
  // the worker then has no subscriber and fails its tool calls at once.
  router.use('/host', (req, res) => {
    const body =
      req.body !== undefined && Object.keys(req.body as object).length > 0
        ? JSON.stringify(req.body)
        : null;
    const upstream = request(
      {
        socketPath: hostSocketPath,
        path: req.url,
        method: req.method,
        headers:
          body === null
            ? {}
            : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      },
      (reply) => {
        res.writeHead(reply.statusCode ?? 502, {
          ...(reply.headers['content-type'] && { 'content-type': reply.headers['content-type'] }),
          'cache-control': 'no-store',
        });
        reply.pipe(res);
        reply.on('error', () => {
          res.destroy();
        });
      },
    );
    res.on('close', () => {
      upstream.destroy();
    });
    upstream.on('error', () => {
      if (res.headersSent) res.destroy();
      else
        res
          .status(503)
          .json({ error: { code: 'host_unavailable', message: 'The host is not answering' } });
    });
    upstream.end(body);
  });

  router.get('/outbox', (req, res, next) => {
    const raw = typeof req.query['after'] === 'string' ? Number(req.query['after']) : 0;
    if (!Number.isInteger(raw) || raw < 0) {
      next(new InvalidInputError('after must be a seq'));
      return;
    }
    let after = raw;
    let open = true;
    res.on('close', () => {
      open = false;
    });
    res.status(200);
    res.setHeader('content-type', 'application/x-ndjson');
    res.setHeader('cache-control', 'no-store');
    res.flushHeaders();
    const pump = async (): Promise<void> => {
      while (open) {
        const ops = await outbox.after(after, BATCH);
        if (ops.length === 0) {
          await new Promise((resolve) => setTimeout(resolve, watchMs));
          continue;
        }
        const chunk = ops.map((op) => JSON.stringify(op)).join('\n') + '\n';
        after = ops[ops.length - 1]?.seq ?? after;
        if (!res.write(chunk)) {
          await new Promise<void>((resolve) => {
            const done = (): void => {
              res.off('drain', done);
              res.off('close', done);
              resolve();
            };
            res.on('drain', done);
            res.on('close', done);
          });
        }
      }
    };
    pump().catch((err: unknown) => {
      if (res.headersSent) res.destroy();
      else next(err);
    });
  });

  // The config push (`runnerApiPaths`): the hub's rows of this machine's projects and agents.
  router.put('/projects/:id', async (req, res) => {
    const { project } = parseWith(RunnerProjectInput, req.body);
    if (project.id !== req.params.id) throw new InvalidInputError('The project does not match');
    await tx.run((r) => writeMachineProject(r, project));
    res.status(204).end();
  });
  router.put('/agents/:id/config', async (req, res) => {
    const { agent, project } = parseWith(RunnerLaunchInput, req.body);
    if (agent.id !== req.params.id) throw new InvalidInputError('The agent does not match');
    await tx.run(async (r) => {
      await writeMachineProject(r, project);
      await writeMachineAgent(r, agent, clock.now());
    });
    res.status(204).end();
  });

  // The ports of this computer for the hub: files, git, GitHub and text search. A path must be
  // inside this machine's home directory (the folder picker) or one of its project folders.
  router.post('/io/:port/:method', async (req, res) => {
    const { port, method } = req.params;
    if (!isPort(port) || !(IO_METHODS[port] as readonly string[]).includes(method)) {
      throw new NotFoundError('route', req.path);
    }
    const args = fromWire(parseWith(IoCallInput, req.body).args) as unknown[];
    const scope = IO_PATH_SCOPE[port][method];
    if (scope !== undefined) {
      const given = args[ioPathArg(port)];
      if (typeof given !== 'string' || !isAbsolute(given)) {
        throw new InvalidInputError('The path must be absolute');
      }
      const path = resolve(given);
      const allowed =
        scope === 'home'
          ? within(await io.fs.home(), path)
          : (await projects.list()).some((p) => within(p.path, path));
      if (!allowed) {
        throw new PathNotAllowedError(
          given,
          scope === 'home' ? 'the home directory' : "the machine's project folders",
        );
      }
    }
    // The hub going away stops a search that is under way.
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) abort.abort();
    });
    const last = args[args.length - 1];
    if (port === 'textSearch' && typeof last === 'object' && last !== null) {
      args[args.length - 1] = { ...last, signal: abort.signal };
    }
    const target = io[port] as unknown as Record<string, (...given: unknown[]) => Promise<unknown>>;
    const fn = target[method];
    if (!fn) throw new NotFoundError('route', req.path);
    const result = await fn.apply(target, args);
    res.set('Cache-Control', 'no-store').json({ result: toWire(result) ?? null });
  });

  // What the hub forwards for a browser: bytes of a project's files, uploads, slash commands,
  // models, the transcript history and the Claude accounts of this computer.
  router.use('/projects/:projectId/files', filesRouter(services.files));
  router.use('/projects/:projectId/uploads', uploadsRouter(services.files));
  router.use('/projects/:projectId/commands', commandsRouter(services.projects, services.host));
  router.use('/history', historyRouter(services.history));
  router.use('/claude-accounts', claudeAccountsRouter(services.accounts));
  router.get('/models', async (_req, res) => {
    const response: ListModelsResponse = { models: await services.host.listModels() };
    res.json(response);
  });

  router.post('/outbox/ack', async (req, res) => {
    const { upTo } = parseWith(OutboxAckInput, req.body);
    await outbox.ack(upTo);
    res.status(204).end();
  });
  return router;
};
