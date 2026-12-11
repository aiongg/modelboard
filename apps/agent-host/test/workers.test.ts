import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeUseCases,
  NO_CHAT_SEARCH,
  NodeFileSystem,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import {
  newAgentId,
  newItemId,
  newMessageId,
  newWorkspaceId,
  WorkerLiveResponse,
  workerPaths,
} from '@modelboard/shared';
import type { AgentId, EntryId, HostEvent } from '@modelboard/shared';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostEventBus } from '../src/link/event-bus.ts';
import { AgentRecords } from '../src/sessions/agent-records.ts';
import { AgentSessionFiles } from '../src/sessions/session-files.ts';
import { InProcessWorkerLauncher } from '../src/supervisor/launcher.ts';
import { SlotScheduler } from '../src/supervisor/slot-scheduler.ts';
import { WorkerSupervisor } from '../src/supervisor/supervisor.ts';
import { startWorker } from '../src/worker/worker.ts';
import { FakeRuntime } from './fakes.ts';

const logger = pino({ level: 'silent' });
let dir: string;
let db: ReturnType<typeof createDatabase>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mb-workers-'));
  mkdirSync(join(dir, 'proj'));
  db = createDatabase(':memory:');
});

afterEach(async () => {
  await db.destroy();
  rmSync(dir, { recursive: true, force: true });
});

const getJson = (socketPath: string, path: string): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const req = request({ socketPath, path, method: 'GET' }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
      });
      res.on('end', () => {
        resolve(JSON.parse(body));
      });
    });
    req.on('error', reject);
    req.end();
  });

const accounts = {
  list: () => Promise.resolve([]),
  configDir: () => Promise.resolve(join(dir, '.claude')),
};

const setup = async () => {
  await runMigrations(db);
  const repos = createRepositories(db);
  const runtime = new FakeRuntime();
  const socketsDir = join(dir, 'agents');
  const launcher = new InProcessWorkerLauncher((agentId, socketPath) =>
    startWorker({
      agentId,
      socketPath,
      release: dir,
      repos,
      runtime,
      accounts,
      clock: systemClock,
      logger,
      idleTimeoutMs: 60_000,
      defaultConfigDir: join(dir, '.claude'),
      quietExitMs: 60_000,
    }),
  );
  const useCasesFor = (bus: HostEventBus) =>
    makeUseCases({
      repos,
      tx: new KyselyTransactionRunner(db),
      clock: systemClock,
      events: bus,
      fs: new NodeFileSystem(dir),
      accounts,
      chatSearch: NO_CHAT_SEARCH,
    });

  /** One agent host process: its own event bus, scheduler and supervisor. */
  const startHost = async () => {
    const bus = new HostEventBus();
    const events: HostEvent[] = [];
    bus.subscribe((e) => events.push(e));
    const supervisor = new WorkerSupervisor({
      launcher,
      socketsDir,
      repos,
      records: new AgentRecords(
        repos,
        bus,
        systemClock,
        new AgentSessionFiles(
          repos,
          systemClock,
          () => Promise.resolve([join(dir, '.claude')]),
          logger,
        ),
      ),
      bus,
      spawnAgents: useCasesFor(bus).spawnAgents,
      board: useCasesFor(bus).board,
      scheduler: new SlotScheduler({
        maxRunning: 6,
        minFreeBytes: 0,
        probe: { availableBytes: () => null },
        logger,
      }),
      logger,
    });
    const started = await supervisor.start();
    return { supervisor, events, started };
  };

  const setupBus = new HostEventBus();
  const { workspace } = await useCasesFor(setupBus).workspaces.openWorkspace({
    id: newWorkspaceId(),
    path: join(dir, 'proj'),
  });
  const { agent } = await useCasesFor(setupBus).agents.createAgent(workspace.id, {
    agentId: newAgentId(),
    itemId: newItemId(),
    x: 0,
    y: 0,
    account: undefined,
  });
  const statusOf = async (id: AgentId) => (await repos.agents.findById(id))?.status;
  return { runtime, launcher, startHost, agent, statusOf };
};

describe('agent workers', () => {
  it('keep a turn running across a host restart; the new host adopts the worker', async () => {
    const t = await setup();
    const first = await t.startHost();
    await first.supervisor.sendMessage(t.agent.id, {
      messageId: newMessageId(),
      text: 'run sleep 20',
      source: 'user',
    });
    await vi.waitFor(() => {
      expect(t.runtime.sessions[0]?.sent).toEqual(['run sleep 20']);
    });
    await vi.waitFor(async () => {
      expect(await t.statusOf(t.agent.id)).toBe('running');
    });

    first.supervisor.close();
    const second = await t.startHost();
    expect(second.started).toEqual({ adopted: 1, recovered: 0 });
    expect(await t.statusOf(t.agent.id)).toBe('running');

    const session = t.runtime.sessions[0];
    if (!session) throw new Error('no session');
    session.emit({
      type: 'entry',
      entry: { id: 'a:1' as EntryId, kind: 'assistant_text', text: 'done' },
    });
    session.endTurn();

    await vi.waitFor(() => {
      const kinds = second.events.flatMap(({ event }) =>
        event.type === 'agent.entry' ? [event.entry.kind] : [],
      );
      expect(kinds).toEqual(['assistant_text', 'turn_result']);
      expect(second.events.at(-1)?.event).toMatchObject({
        type: 'agent.upserted',
        agent: { id: t.agent.id, status: 'idle' },
      });
    });
    expect(
      first.events.some(
        ({ event }) => event.type === 'agent.entry' && event.entry.kind === 'turn_result',
      ),
    ).toBe(false);
    // The worker serves what it published, for reads before the session file has it.
    const live = WorkerLiveResponse.parse(
      await getJson(join(dir, 'agents', `${t.agent.id}.sock`), workerPaths.live()),
    );
    expect(live.entries.map((e) => e.kind)).toEqual([
      'user_message',
      'assistant_text',
      'turn_result',
    ]);
    expect(t.launcher.workers.size).toBe(1);

    second.supervisor.close();
    await t.launcher.shutdown('test over');
  });
});

describe('SlotScheduler', () => {
  it('holds turns while memory is low and admits them in order once it is free', () => {
    vi.useFakeTimers();
    try {
      let available = 2 * 1024 ** 3;
      const scheduler = new SlotScheduler({
        maxRunning: 6,
        minFreeBytes: 4 * 1024 ** 3,
        probe: { availableBytes: () => available },
        logger,
      });
      const admitted: string[] = [];
      const a = newAgentId();
      const b = newAgentId();
      expect(scheduler.request(a, () => admitted.push('a'))).toBe(false);
      expect(scheduler.request(b, () => admitted.push('b'))).toBe(false);
      vi.advanceTimersByTime(60_000);
      expect(admitted).toEqual([]);
      expect(scheduler.queued).toEqual([a, b]);

      available = 8 * 1024 ** 3;
      vi.advanceTimersByTime(5_000);
      expect(admitted).toEqual(['a', 'b']);
      expect(scheduler.running).toBe(2);
      scheduler.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
