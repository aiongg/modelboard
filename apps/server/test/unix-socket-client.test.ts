import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NotFoundError } from '@modelboard/core';
import {
  FALLBACK_MODELS,
  internalPaths,
  newAgentId,
  newMessageId,
  newWorkspaceId,
} from '@modelboard/shared';
import type { HostEvent, ItemId, PermissionRequestId } from '@modelboard/shared';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostUnavailableError } from '../src/agent-host/client.ts';
import { UnixSocketAgentHostClient } from '../src/agent-host/unix-socket-client.ts';

let dir: string;
let socketPath: string;
let host: Server | null;
let streams: ServerResponse[];
let client: UnixSocketAgentHostClient;
const onResync = vi.fn();

/** A stand-in agent host: answers a few routes and keeps event streams open. */
const startHost = async (): Promise<void> => {
  const server = createServer((req, res) => {
    if (req.url === internalPaths.events()) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(': connected\n\n');
      streams.push(res);
      return;
    }
    if (req.url === internalPaths.health()) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"status":"ok"}');
      return;
    }
    if (req.url?.includes('/entries')) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"entries":[]}');
      return;
    }
    if (req.url?.includes('/permissions/')) {
      res.writeHead(404, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          error: { code: 'not_found', message: 'gone', details: { entity: 'permission', id: 'r' } },
        }),
      );
      return;
    }
    req.resume();
    req.on('end', () => res.writeHead(202).end());
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  host = server;
};

const stopHost = async (): Promise<void> => {
  for (const s of streams.splice(0)) s.destroy();
  const server = host;
  host = null;
  if (server) await new Promise((resolve) => server.close(resolve));
};

const event = (): HostEvent => ({
  workspaceId: newWorkspaceId(),
  event: { type: 'board.item_deleted', itemId: crypto.randomUUID() as ItemId },
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mb-client-'));
  socketPath = join(dir, 'host.sock');
  streams = [];
  host = null;
  onResync.mockClear();
  client = new UnixSocketAgentHostClient({
    socketPath,
    fallbackModels: FALLBACK_MODELS,
    logger: pino({ level: 'silent' }),
    onResync,
  });
});

afterEach(async () => {
  await client.close();
  await stopHost();
  rmSync(dir, { recursive: true, force: true });
});

describe('UnixSocketAgentHostClient', () => {
  it('reports a missing host as unavailable', async () => {
    expect(await client.health()).toBe(false);
    await expect(client.interrupt(newAgentId())).rejects.toBeInstanceOf(HostUnavailableError);
    await expect(client.listEntries(newAgentId(), 0)).rejects.toBeInstanceOf(HostUnavailableError);
    expect(await client.listModels()).toEqual(FALLBACK_MODELS);
  });

  it('sends commands and maps host errors', async () => {
    await startHost();
    expect(await client.health()).toBe(true);
    await client.sendMessage(newAgentId(), {
      messageId: newMessageId(),
      text: 'hi',
      source: 'user',
      attachments: [],
    });
    await expect(
      client.decidePermission(newAgentId(), 'r' as PermissionRequestId, { decision: 'allow' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await client.listEntries(newAgentId(), 5)).toEqual([]);
  });

  it('forwards events and reconnects after the host restarts', async () => {
    await startHost();
    const received: HostEvent[] = [];
    client.subscribe((e) => received.push(e));
    await vi.waitFor(() => {
      expect(streams).toHaveLength(1);
    });
    const first = event();
    streams[0]?.write(`data: ${JSON.stringify(first)}\n\n`);
    await vi.waitFor(() => {
      expect(received).toEqual([first]);
    });

    await stopHost();
    await startHost();
    await vi.waitFor(
      () => {
        expect(streams).toHaveLength(1);
      },
      { timeout: 5_000 },
    );
    const second = event();
    streams[0]?.write(`data: ${JSON.stringify(second)}\n\n`);
    await vi.waitFor(() => {
      expect(received).toEqual([first, second]);
    });
    expect(onResync).toHaveBeenCalledTimes(1);
  });
});
