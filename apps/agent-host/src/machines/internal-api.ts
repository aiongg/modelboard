import { readFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:http';
import { InternalMachinesResponse, internalApiPaths } from '@modelboard/shared';
import type { InternalMachine } from '@modelboard/shared';

/** The hub server's internal routes (`internalApiPaths`), as the hub's host calls them. */
export interface InternalApi {
  machines(): Promise<InternalMachine[]>;
  /** `GET /api<path>` on the machine; resolves once the response headers are in. */
  open(machineId: string, path: string, signal: AbortSignal): Promise<IncomingMessage>;
  /** `POST /api<path>` on the machine with a JSON body; returns the status. */
  post(machineId: string, path: string, body: unknown): Promise<number>;
}

const call = async (
  files: { socket: string; secret: string },
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<IncomingMessage> => {
  const secret = (await readFile(files.secret, 'utf8')).trim();
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = request(
      {
        socketPath: files.socket,
        path,
        method,
        ...(signal && { signal }),
        headers: {
          authorization: `Bearer ${secret}`,
          ...(payload !== null && {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(payload),
          }),
        },
      },
      resolve,
    );
    req.on('error', reject);
    req.end(payload);
  });
};

const readAll = async (res: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
};

export const internalApiClient = (files: { socket: string; secret: string }): InternalApi => ({
  machines: async () => {
    const res = await call(files, 'GET', internalApiPaths.machines(), undefined);
    const text = await readAll(res);
    if (res.statusCode !== 200)
      throw new Error(`Listing machines failed: ${String(res.statusCode)}`);
    return InternalMachinesResponse.parse(JSON.parse(text)).machines;
  },
  open: (machineId, path, signal) =>
    call(files, 'GET', internalApiPaths.machine(machineId, path), undefined, signal),
  post: async (machineId, path, body) => {
    const res = await call(files, 'POST', internalApiPaths.machine(machineId, path), body);
    res.resume();
    return res.statusCode ?? 500;
  },
});
