import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NotFoundError } from '@modelboard/core';
import {
  FALLBACK_MODELS,
  internalPaths,
  newAgentId,
  newMessageId,
  newProjectId,
} from '@modelboard/shared';
import type { AgentId, PermissionRequestId } from '@modelboard/shared';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostEventBus } from '../src/link/event-bus.ts';
import { createLinkServer, listenOnSocket } from '../src/link/server.ts';
import type { LinkServer } from '../src/link/server.ts';

let dir: string;
let socketPath: string;
let link: LinkServer;
const bus = new HostEventBus();
const known = newAgentId();
const commands = {
  sendMessage: vi.fn((id: AgentId) =>
    id === known ? Promise.resolve() : Promise.reject(new NotFoundError('agent', id)),
  ),
  interrupt: vi.fn(() => Promise.resolve()),
  decidePermission: vi.fn((_id: AgentId, requestId: PermissionRequestId) =>
    Promise.resolve(requestId === 'r1'),
  ),
  reloadConfig: vi.fn(() => Promise.resolve()),
  stop: vi.fn(() => Promise.resolve()),
};
const stepEntries = vi.fn((_id: AgentId, _toolUseId: string) => Promise.resolve([]));
const entries = vi.fn((id: AgentId, _after: number) =>
  id === known ? Promise.resolve([]) : Promise.reject(new NotFoundError('agent', id)),
);
const transcripts = {
  listFirst: vi.fn(() => Promise.resolve([])),
  listRecent: vi.fn(() => Promise.resolve([])),
  stepEntries,
  findEntry: vi.fn(() => Promise.resolve(null)),
};

const call = (method: string, path: string, body?: unknown) =>
  new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ socketPath, path, method }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (text += c));
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, body: text ? (JSON.parse(text) as unknown) : null });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'mb-link-'));
  socketPath = join(dir, 'run', 'host.sock');
  link = createLinkServer({
    commands,
    models: () => Promise.resolve([...FALLBACK_MODELS]),
    transcriptRetention: () => Promise.resolve([]),
    entries,
    transcripts,
    slashCommands: (cwd, account) =>
      Promise.resolve([{ name: cwd, description: account ?? '', argumentHint: '', aliases: [] }]),
    summarize: () => Promise.reject(new Error('No model in tests')),
    catchupRefresh: () => Promise.reject(new Error('No model in tests')),
    forkTranscript: () => Promise.resolve(),
    rewind: () => Promise.reject(new Error('unused')),
    bus,
    logger: pino({ level: 'silent' }),
    heartbeatMs: 50,
  });
  await listenOnSocket(link.server, socketPath);
});

afterEach(async () => {
  link.endStreams();
  await new Promise((resolve) => link.server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});

describe('link server', () => {
  it('lists the commands of a folder and account', async () => {
    const cwd = '/work/a b&c';
    expect(await call('GET', internalPaths.commands(cwd, 'work'))).toMatchObject({
      status: 200,
      body: { commands: [{ name: cwd, description: 'work' }] },
    });
    expect(await call('GET', internalPaths.commands(cwd, null))).toMatchObject({
      body: { commands: [{ description: '' }] },
    });
  });

  it('listens on an owner-only socket and refuses a second host', async () => {
    expect(statSync(socketPath).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, 'run')).mode & 0o777).toBe(0o700);
    const other = createLinkServer({
      commands,
      models: () => Promise.resolve([]),
      transcriptRetention: () => Promise.resolve([]),
      entries,
      transcripts,
      slashCommands: () => Promise.resolve([]),
      summarize: () => Promise.reject(new Error('No model in tests')),
      catchupRefresh: () => Promise.reject(new Error('No model in tests')),
      forkTranscript: () => Promise.resolve(),
      rewind: () => Promise.reject(new Error('unused')),
      bus,
      logger: pino({ level: 'silent' }),
    });
    await expect(listenOnSocket(other.server, socketPath)).rejects.toThrow(
      'Another process is listening',
    );
    expect(await call('GET', internalPaths.health())).toEqual({
      status: 200,
      body: { status: 'ok' },
    });
    expect(await call('GET', internalPaths.models())).toMatchObject({ status: 200 });
  });

  it('serves a subagent run by the tool call that started it', async () => {
    stepEntries.mockClear();
    expect(await call('GET', internalPaths.agentStepEntries(known, 'toolu_a/b'))).toEqual({
      status: 200,
      body: { entries: [] },
    });
    expect(stepEntries).toHaveBeenCalledWith(known, 'toolu_a/b');
  });

  it('validates commands and maps errors to api error bodies', async () => {
    const message = { messageId: newMessageId(), text: 'hi', source: 'user' };
    expect((await call('POST', internalPaths.agentMessages(known), message)).status).toBe(202);
    expect(commands.sendMessage).toHaveBeenCalledWith(known, { ...message, attachments: [] });
    expect(await call('POST', internalPaths.agentMessages(known), { text: '' })).toMatchObject({
      status: 400,
      body: { error: { code: 'validation_failed' } },
    });
    expect(await call('POST', internalPaths.agentMessages(newAgentId()), message)).toMatchObject({
      status: 404,
      body: { error: { code: 'not_found', details: { entity: 'agent' } } },
    });
    const permission = (id: string) =>
      call('POST', internalPaths.agentPermission(known, id as PermissionRequestId), {
        decision: 'allow',
      });
    expect((await permission('r1')).status).toBe(202);
    expect((await permission('r2')).status).toBe(404);
    expect((await call('POST', internalPaths.agentStop(known))).status).toBe(202);
    expect((await call('GET', '/internal/nope')).status).toBe(404);
    expect(await call('GET', internalPaths.agentEntries(known, 2 ** 52))).toEqual({
      status: 200,
      body: { entries: [] },
    });
    expect(entries).toHaveBeenLastCalledWith(known, 2 ** 52);
    expect((await call('GET', internalPaths.agentEntries(known, -1))).status).toBe(400);
    expect((await call('GET', internalPaths.agentEntries(newAgentId()))).status).toBe(404);
    const last = internalPaths.agentTranscriptEnd(known, 'last', {
      limit: 3,
      kinds: ['user_message', 'turn_result'],
    });
    expect(await call('GET', last)).toEqual({ status: 200, body: { entries: [] } });
    expect(transcripts.listRecent).toHaveBeenLastCalledWith(known, 3, [
      'user_message',
      'turn_result',
    ]);
    const first = internalPaths.agentTranscriptEnd(known, 'first', { limit: 1 });
    expect((await call('GET', first)).status).toBe(200);
    expect(transcripts.listFirst).toHaveBeenLastCalledWith(known, 1, undefined);
    expect((await call('GET', first.replace('limit=1', 'limit=0'))).status).toBe(400);
    expect((await call('GET', `${last}&kinds=nope`)).status).toBe(400);
  });

  it('streams host events with heartbeats', async () => {
    const projectId = newProjectId();
    const received = await new Promise<string>((resolve, reject) => {
      const req = request({ socketPath, path: internalPaths.events() }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          text += chunk;
          if (text.includes(': heartbeat') && text.includes('data: ')) {
            req.destroy();
            resolve(text);
          }
        });
        setTimeout(() => {
          bus.publish(projectId, {
            type: 'board.item_deleted',
            itemId: crypto.randomUUID() as never,
          });
        }, 10);
      });
      req.on('error', reject);
      req.end();
    });
    const line = received.split('\n').find((l) => l.startsWith('data: '));
    expect(JSON.parse(line?.slice(6) ?? '')).toMatchObject({
      projectId,
      event: { type: 'board.item_deleted' },
    });
  });
});
