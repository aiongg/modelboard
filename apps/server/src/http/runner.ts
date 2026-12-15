import { InvalidInputError } from '@modelboard/core';
import type { OutboxRepository } from '@modelboard/core';
import { OutboxAckInput } from '@modelboard/shared';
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

/**
 * Mounted at `/api/runner`: what the hub's host calls on a machine over its link, never a browser.
 * `GET /outbox?after=<seq>` stays open and writes each op as a line of JSON as soon as it is
 * committed; `POST /outbox/ack {upTo}` deletes what the hub applied.
 */
export const runnerRouter = (
  outbox: OutboxRepository,
  linked: LinkedRequests,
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

  router.post('/outbox/ack', async (req, res) => {
    const { upTo } = parseWith(OutboxAckInput, req.body);
    await outbox.ack(upTo);
    res.status(204).end();
  });
  return router;
};
