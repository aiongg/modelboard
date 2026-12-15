import { request } from 'node:http';
import { WorkerStreamMessage, withProjectNames } from '@modelboard/shared';
import type { WorkerHello } from '@modelboard/shared';
import type { Logger } from 'pino';

const COMMAND_TIMEOUT_MS = 10_000;

/** The worker is not there (no socket, refused, broke off) or is on its way out. */
export class WorkerGoneError extends Error {}

/**
 * Where a worker's socket routes are reached: on this computer's unix socket, or through the
 * hub's peer socket and a machine's link (`remote-workers.ts`).
 */
export interface WorkerEndpoint {
  socketPath: string;
  /** The request path for a worker path. */
  path(workerPath: string): string;
  /** Headers every request carries (the peer api's secret). */
  headers(): Promise<Record<string, string>>;
}

export const localEndpoint = (socketPath: string): WorkerEndpoint => ({
  socketPath,
  path: (workerPath) => workerPath,
  headers: () => Promise.resolve({}),
});

export interface WorkerReply {
  status: number;
  body: unknown;
}

/** One request to a worker socket. Connection failures become WorkerGoneError. */
export const workerRequest = async (
  endpoint: WorkerEndpoint,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  timeoutMs = COMMAND_TIMEOUT_MS,
): Promise<WorkerReply> => {
  const extra = await endpoint.headers().catch((err: unknown) => {
    throw new WorkerGoneError(err instanceof Error ? err.message : String(err));
  });
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request(
      {
        socketPath: endpoint.socketPath,
        path: endpoint.path(path),
        method,
        timeout: timeoutMs,
        headers: {
          ...extra,
          ...(payload && {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown;
          try {
            parsed = text === '' ? undefined : (JSON.parse(text) as unknown);
          } catch {
            parsed = text;
          }
          resolve({ status: res.statusCode ?? 500, body: parsed });
        });
        res.on('error', (err) => {
          reject(new WorkerGoneError(`Worker reply broke off: ${err.message}`));
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new WorkerGoneError('The worker did not answer in time'));
    });
    req.on('error', (err) => {
      reject(err instanceof WorkerGoneError ? err : new WorkerGoneError(err.message));
    });
    req.end(payload);
  });
};

export interface WorkerStream {
  hello: WorkerHello;
  /** Closes the stream; `onClose` is not called. */
  close: () => void;
}

export interface WorkerStreamHandlers {
  onMessage: (message: WorkerStreamMessage) => void;
  /** The stream ended without `close` being called. */
  onClose: () => void;
  logger: Logger;
}

/**
 * Opens a worker's event stream and resolves with its hello (the first line). Lines this host
 * does not understand, from a newer worker, are skipped.
 */
export const openWorkerStream = async (
  endpoint: WorkerEndpoint,
  path: string,
  handlers: WorkerStreamHandlers,
  helloTimeoutMs: number,
): Promise<WorkerStream> => {
  const extra = await endpoint.headers().catch((err: unknown) => {
    throw new WorkerGoneError(err instanceof Error ? err.message : String(err));
  });
  return new Promise((resolve, reject) => {
    let hello: WorkerHello | null = null;
    let closedByUs = false;
    let ended = false;
    const req = request({
      socketPath: endpoint.socketPath,
      path: endpoint.path(path),
      method: 'GET',
      headers: extra,
    });
    const timer = setTimeout(() => {
      req.destroy(new WorkerGoneError('The worker sent no hello'));
    }, helloTimeoutMs);
    const end = (err?: Error): void => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      if (hello === null) reject(err ?? new WorkerGoneError('The worker stream ended'));
      else if (!closedByUs) handlers.onClose();
    };
    const line = (text: string): void => {
      if (text.trim() === '') return;
      let parsed;
      try {
        parsed = WorkerStreamMessage.safeParse(withProjectNames(JSON.parse(text)));
      } catch {
        parsed = undefined;
      }
      if (!parsed?.success) {
        handlers.logger.debug({ line: text.slice(0, 200) }, 'skipped a worker message');
        return;
      }
      const message = parsed.data;
      if (hello === null) {
        if (message.type !== 'hello') {
          req.destroy(new WorkerGoneError('The worker stream did not start with a hello'));
          return;
        }
        hello = message.hello;
        clearTimeout(timer);
        resolve({
          hello,
          close: () => {
            closedByUs = true;
            req.destroy();
          },
        });
        return;
      }
      handlers.onMessage(message);
    };
    req.on('response', (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        req.destroy(new WorkerGoneError(`Worker stream answered ${String(res.statusCode)}`));
        return;
      }
      res.setEncoding('utf8');
      let buffer = '';
      res.on('data', (chunk: string) => {
        buffer += chunk;
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          line(buffer.slice(0, newline));
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
        }
      });
      res.on('close', () => {
        end();
      });
    });
    req.on('error', (err) => {
      end(err instanceof WorkerGoneError ? err : new WorkerGoneError(err.message));
    });
    req.end();
  });
};
