import { InvalidInputError } from '@modelboard/core';
import { writeMachineAgent, writeMachineProject } from '@modelboard/core';
import type { Clock, OutboxRepository, TransactionRunner } from '@modelboard/core';
import { OutboxAckInput, RunnerLaunchInput, RunnerProjectInput } from '@modelboard/shared';
import { request } from 'node:http';
import { Router } from 'express';
import type { LinkedRequests } from '../machines/hub-link.ts';
import { ApiHttpError } from './errors.ts';
import { parseWith } from './validate.ts';

/** How often the live tail looks for ops written by other processes. */
const WATCH_MS = 100;
const BATCH = 200;

export interface RunnerRouterOptions {
  watchMs?: number;
}

/** What the config push writes with. */
export interface RunnerStore {
  tx: TransactionRunner;
  clock: Clock;
}

/**
 * Mounted at `/api/runner`: what the hub's host calls on a machine over its link, never a browser.
 * `GET /outbox?after=<seq>` stays open and writes each op as a line of JSON as soon as it is
 * committed; `POST /outbox/ack {upTo}` deletes what the hub applied.
 */
export const runnerRouter = (
  outbox: OutboxRepository,
  linked: LinkedRequests,
  hostSocketPath: string,
  { tx, clock }: RunnerStore,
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
    if (project.id !== req.params['id']) throw new InvalidInputError('The project does not match');
    await tx.run((r) => writeMachineProject(r, project));
    res.status(204).end();
  });
  router.put('/agents/:id/config', async (req, res) => {
    const { agent, project } = parseWith(RunnerLaunchInput, req.body);
    if (agent.id !== req.params['id']) throw new InvalidInputError('The agent does not match');
    await tx.run(async (r) => {
      await writeMachineProject(r, project);
      await writeMachineAgent(r, agent, clock.now());
    });
    res.status(204).end();
  });

  router.post('/outbox/ack', async (req, res) => {
    const { upTo } = parseWith(OutboxAckInput, req.body);
    await outbox.ack(upTo);
    res.status(204).end();
  });
  return router;
};
