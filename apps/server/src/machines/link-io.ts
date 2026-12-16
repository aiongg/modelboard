import { ioReply, linkIoPorts, toWire } from '@modelboard/core';
import type { IoCall, IoPorts } from '@modelboard/core';
import { MachineUnavailableError } from '../agent-host/client.ts';
import type { MachineLinks } from './machine-links.ts';

/** How long a machine may take to answer one port call. */
const CALL_TIMEOUT_MS = 60_000;

/**
 * One call of a port of a machine's computer, as `POST /api/runner/io/<port>/<method>` over its
 * link. An offline machine, a dropped link or no answer in time is `machine_unavailable`; the
 * machine's own refusals come back as the errors the port throws.
 */
export const linkIoCall =
  (links: MachineLinks, machineId: string): IoCall =>
  (port, method, args, signal) =>
    new Promise((resolve, reject) => {
      const offline = (why: string): MachineUnavailableError =>
        new MachineUnavailableError(`The machine ${why}`);
      let stream;
      try {
        stream = links.request(machineId, {
          ':method': 'POST',
          ':path': `/api/runner/io/${port}/${method}`,
          'content-type': 'application/json',
        });
      } catch {
        reject(offline('refused the request'));
        return;
      }
      if (!stream) {
        reject(offline('is offline'));
        return;
      }
      const call = stream;
      let status = 0;
      const chunks: Buffer[] = [];
      const timer = setTimeout(() => {
        call.close();
      }, CALL_TIMEOUT_MS);
      const abort = (): void => {
        call.close();
      };
      signal?.addEventListener('abort', abort, { once: true });
      call.on('error', () => undefined);
      call.on('response', (headers) => {
        status = headers[':status'] ?? 502;
      });
      call.on('data', (chunk: Buffer) => chunks.push(chunk));
      call.on('close', () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (status === 0) {
          reject(signal?.aborted ? new Error('aborted') : offline('did not answer'));
          return;
        }
        try {
          resolve(ioReply(status, Buffer.concat(chunks).toString('utf8')));
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
      call.end(JSON.stringify({ args: toWire(args) }));
    });

/** The ports of a machine's computer, over its link. */
export const linkPortsOf = (links: MachineLinks, machineId: string): IoPorts =>
  linkIoPorts(linkIoCall(links, machineId));
