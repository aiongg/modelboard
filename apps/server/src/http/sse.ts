import { SSE_HEARTBEAT_MS } from '@modelboard/shared';
import type { WorkspaceEvent } from '@modelboard/shared';
import type { Request, Response } from 'express';

/** Client reconnect delay the browser's EventSource uses after a drop. */
const RETRY_MS = 3_000;

/**
 * Turns the response into a server-sent event stream. `subscribe` receives functions to send
 * an event and to end the stream, and returns the unsubscribe that runs when the stream closes.
 */
export const openEventStream = (
  req: Request,
  res: Response,
  subscribe: (send: (event: WorkspaceEvent) => void, end: () => void) => () => void,
  heartbeatMs: number = SSE_HEARTBEAT_MS,
): void => {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  // no-transform also keeps the compression middleware off the stream.
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  res.write(`retry: ${RETRY_MS}\n\n`);

  const unsubscribe = subscribe(
    (event) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    },
    () => {
      res.end();
    },
  );
  const heartbeat = setInterval(() => {
    res.write(': heartbeat\n\n');
  }, heartbeatMs);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
};
