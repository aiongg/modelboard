import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  localIoDeps,
  makeUseCases,
  NO_QUOTA,
  NO_TEXT_SEARCH,
  NO_GITHUB,
  NO_TRANSCRIPTS,
  NO_GIT,
  NodeFileSystem,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import {
  DEFAULT_HANDOFF_INSTRUCTION,
  FALLBACK_MODELS,
  handoffWritten,
  isHandoffTurn,
  newAgentId,
  newMessageId,
  newProjectId,
  newTaskId,
  PEER_HOPS_MAX,
  PEER_TOOL_NAMES,
  toTimestamp,
  WORKER_PROTOCOL_VERSION,
  WorkerLiveResponse,
  workerPaths,
} from '@modelboard/shared';
import type {
  Account,
  AccountQuota,
  Agent,
  AgentId,
  EntryId,
  HostEvent,
  MessageSource,
  WorkerHandoffInput,
  WorkerTaskSignal,
} from '@modelboard/shared';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostEventBus } from '../src/link/event-bus.ts';
import { AgentRecords } from '../src/sessions/agent-records.ts';
import { AgentSessionFiles } from '../src/sessions/session-files.ts';
import { InProcessWorkerLauncher } from '../src/supervisor/launcher.ts';
import { HandoffScheduler } from '../src/supervisor/handoff-scheduler.ts';
import { SlotScheduler } from '../src/supervisor/slot-scheduler.ts';
import type { TaskSessions } from '../src/supervisor/task-sessions.ts';
import { AutoAccount } from '../src/supervisor/auto-account.ts';
import { WorkerSupervisor } from '../src/supervisor/supervisor.ts';
import type { SupervisorDeps } from '../src/supervisor/supervisor.ts';
import { startWorker } from '../src/worker/worker.ts';
import { FakeRuntime, noPeers, turnResult } from './fakes.ts';

const logger = pino({ level: 'silent' });
let dir: string;
let db: ReturnType<typeof createDatabase>['db'];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mb-workers-'));
  mkdirSync(join(dir, 'proj'));
  db = createDatabase({ dialect: 'sqlite', path: ':memory:' }).db;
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

const ACCOUNTS: Account[] = [
  { name: 'b', label: 'b', identity: null, signedIn: null, active: false },
];
const accounts = {
  list: () => Promise.resolve(ACCOUNTS),
  configDir: () => Promise.resolve(join(dir, '.claude')),
};

const setup = async () => {
  await runMigrations({ db, dialect: 'sqlite' });
  const repos = createRepositories(db);
  const runtime = new FakeRuntime();
  const socketsDir = join(dir, 'agents');
  const launcher = new InProcessWorkerLauncher((agentId, socketPath) =>
    startWorker({
      agentId,
      socketPath,
      release: dir,
      repos,
      tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
      io: {
        fs: new NodeFileSystem(dir),
        github: NO_GITHUB,
        git: NO_GIT,
        textSearch: NO_TEXT_SEARCH,
      },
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
      tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
      clock: systemClock,
      events: bus,
      boardEvents: bus,
      ...localIoDeps(repos, {
        fs: new NodeFileSystem(dir),
        git: NO_GIT,
        github: NO_GITHUB,
        textSearch: NO_TEXT_SEARCH,
      }),
      accounts,
      quota: NO_QUOTA,
      transcripts: NO_TRANSCRIPTS,
    });

  /** One agent host process: its own event bus, scheduler and supervisor. */
  const startHost = async (
    beforeStart?: (agentId: AgentId) => Promise<void>,
    taskRuntime?: TaskSessions,
    more: Pick<SupervisorDeps, 'beforeTurn' | 'onTurnLimit'> = {},
  ) => {
    const bus = new HostEventBus();
    const events: Extract<HostEvent, { event: unknown }>[] = [];
    bus.subscribe((e) => {
      if ('event' in e) events.push(e);
    });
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
      tasks: useCasesFor(bus).tasks,
      taskSessions: useCasesFor(bus).taskSessions,
      clock: systemClock,
      peers: noPeers(),
      agents: useCasesFor(bus).agents,
      models: () => Promise.resolve([...FALLBACK_MODELS]),
      scheduler: new SlotScheduler({
        maxRunning: 6,
        minFreeBytes: 0,
        probe: { availableBytes: () => null },
        logger,
      }),
      logger,
      ...(beforeStart && { beforeStart }),
      ...(taskRuntime && { taskRuntime }),
      ...more,
    });
    const started = await supervisor.start();
    return { supervisor, events, started };
  };

  const setupBus = new HostEventBus();
  const { project } = await useCasesFor(setupBus).projects.openProject({
    id: newProjectId(),
    path: join(dir, 'proj'),
  });
  const { agent } = await useCasesFor(setupBus).agents.createAgent(project.id, {
    agentId: newAgentId(),
    account: undefined,
  });
  const statusOf = async (id: AgentId) => (await repos.agents.findById(id))?.status;
  return { runtime, launcher, startHost, agent, statusOf, repos, useCases: useCasesFor(setupBus) };
};

describe('agent workers', () => {
  it('keep a turn running across a host restart; the new host adopts the worker', async () => {
    const t = await setup();
    const first = await t.startHost();
    await first.supervisor.sendMessage(t.agent.id, {
      messageId: newMessageId(),
      text: 'run sleep 20',
      source: 'user',
      attachments: [],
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

/**
 * A worker on `socketPath` that says hello with `protocolVersion`, followed in the same write
 * by `afterHello`, and takes every command, keeping what it was sent.
 */
const fakeWorker = async (
  socketPath: string,
  agentId: AgentId,
  protocolVersion: number,
  afterHello: object[] = [],
) => {
  const posts: { path: string; body: unknown }[] = [];
  let stream: ServerResponse | null = null;
  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === workerPaths.events()) {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      const hello = {
        protocolVersion,
        release: '/old',
        agentId,
        pid: 1,
        status: 'idle',
        slot: 'none',
      };
      res.write(
        [{ type: 'hello', hello }, ...afterHello].map((m) => `${JSON.stringify(m)}\n`).join(''),
      );
      stream = res;
      return;
    }
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      posts.push({ path: req.url ?? '', body: body === '' ? null : (JSON.parse(body) as unknown) });
      res.writeHead(202).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return {
    posts,
    emit: (message: object) => stream?.write(`${JSON.stringify(message)}\n`),
    close: () => {
      stream?.end();
      server.close();
    },
  };
};

describe('agent messages', () => {
  it('are refused to a worker on an earlier release, and a turn’s hops reach the tools', async () => {
    const t = await setup();
    const socketsDir = join(dir, 'agents');
    mkdirSync(socketsDir, { recursive: true });
    const worker = await fakeWorker(join(socketsDir, `${t.agent.id}.sock`), t.agent.id, 2);
    const host = await t.startHost();
    const message = (source: MessageSource) => ({
      messageId: newMessageId(),
      text: 'hi',
      source,
      attachments: [],
    });
    const peer = { machineId: 'hub', machineName: 'Studio', title: 'Planner' };
    for (const source of [
      { agentId: newAgentId(), agentSend: true as const },
      { agentId: newAgentId(), peer },
    ]) {
      await expect(host.supervisor.sendMessage(t.agent.id, message(source))).rejects.toMatchObject({
        code: 'unavailable',
        message: expect.stringMatching(/older version/) as unknown,
      });
    }
    // The user's messages and the first prompt of an agent another agent opened still go.
    await host.supervisor.sendMessage(t.agent.id, message('user'));
    await host.supervisor.sendMessage(t.agent.id, message({ agentId: newAgentId() }));
    expect(worker.posts.map((p) => p.path)).toEqual([
      workerPaths.messages(),
      workerPaths.messages(),
    ]);

    // A turn at the end of a chain: agent_send refuses and tells the agent to stop.
    worker.emit({
      type: 'tool_call',
      callId: 'c1',
      name: PEER_TOOL_NAMES.send,
      args: { agentId: newAgentId(), text: 'more' },
      hops: PEER_HOPS_MAX,
    });
    await vi.waitFor(() => {
      expect(worker.posts.at(-1)?.path).toBe(workerPaths.toolResult('c1'));
    });
    expect(worker.posts.at(-1)?.body).toMatchObject({
      isError: true,
      text: expect.stringMatching(/report to the user/) as unknown,
    });
    host.supervisor.close();
    worker.close();
  });
});

describe('worker stream', () => {
  it('delivers the signals a worker replays in the same chunk as its hello', async () => {
    const t = await setup();
    const socketsDir = join(dir, 'agents');
    mkdirSync(socketsDir, { recursive: true });
    const signals: WorkerTaskSignal[] = [];
    const taskRuntime = {
      signal: (_agentId: AgentId, signal: WorkerTaskSignal) => {
        signals.push(signal);
        return Promise.resolve();
      },
      reconcile: () => Promise.resolve(),
      processDied: () => Promise.resolve(),
      output: () => undefined,
      agentChanged: () => undefined,
    } as unknown as TaskSessions;
    const replayed: WorkerTaskSignal[] = [
      { kind: 'turn_started' },
      { kind: 'compacted', trigger: 'auto' },
      { kind: 'compacted', trigger: 'manual' },
    ];
    const worker = await fakeWorker(
      join(socketsDir, `${t.agent.id}.sock`),
      t.agent.id,
      WORKER_PROTOCOL_VERSION,
      replayed.map((signal) => ({ type: 'task', signal })),
    );
    const host = await t.startHost(undefined, taskRuntime);
    await vi.waitFor(() => {
      expect(signals).toEqual(replayed);
    });
    host.supervisor.close();
    worker.close();
  });
});

describe('worker start', () => {
  it('runs the before-start step for the agent ahead of launching its worker', async () => {
    const t = await setup();
    const seen: [AgentId, number][] = [];
    const host = await t.startHost((agentId) => {
      seen.push([agentId, t.launcher.workers.size]);
      return Promise.resolve();
    });
    await host.supervisor.sendMessage(t.agent.id, {
      messageId: newMessageId(),
      text: 'hello',
      source: 'user',
      attachments: [],
    });
    expect(seen).toEqual([[t.agent.id, 0]]);
    expect(t.launcher.workers.size).toBe(1);
    host.supervisor.close();
    await t.launcher.shutdown('test over');
  });
});

describe('config changes', () => {
  it('leave a line with the old and new model and effort, also when no worker runs', async () => {
    const t = await setup();
    const host = await t.startHost();
    const change = async (patch: { model?: string; effort?: 'high' }) => {
      const { agent, before } = await t.useCases.agents.updateAgent(t.agent.id, patch);
      const settings = ({ model, effort, account }: typeof agent) => ({ model, effort, account });
      await host.supervisor.reloadConfig(t.agent.id, {
        before: settings(before),
        after: settings(agent),
      });
    };
    await change({ model: 'opus', effort: 'high' });
    // Picking the same model again changes nothing and writes nothing.
    await change({ model: 'opus' });
    const notices = host.events.flatMap(({ event }) =>
      event.type === 'agent.entry' && event.entry.kind === 'notice' ? [event.entry] : [],
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]?.config).toEqual({
      model: { from: t.agent.model, to: 'opus' },
      effort: { from: t.agent.effort, to: 'high' },
    });
    expect(t.launcher.workers.size).toBe(0);
    host.supervisor.close();
  });
});

describe('changeRunConfig', () => {
  it('lets a running turn keep its model and switches at its end, with the line', async () => {
    const t = await setup();
    const host = await t.startHost();
    await host.supervisor.sendMessage(t.agent.id, {
      messageId: newMessageId(),
      text: 'fix the parser',
      source: 'user',
      attachments: [],
    });
    await vi.waitFor(async () => {
      expect(await t.statusOf(t.agent.id)).toBe('running');
      expect(t.runtime.sessions).toHaveLength(1);
    });
    const session = t.runtime.sessions[0];
    if (!session) throw new Error('no session');
    expect(await host.supervisor.changeRunConfig(t.agent.id, { model: 'opus' })).toBe(true);
    expect((await t.repos.agents.findById(t.agent.id))?.model).toBe('opus');
    const notices = () =>
      host.events.flatMap(({ event }) =>
        event.type === 'agent.entry' && event.entry.kind === 'notice' && event.entry.config
          ? [event.entry]
          : [],
      );
    expect(session.models).toEqual([]);
    expect(notices()).toEqual([]);

    session.endTurn();
    await vi.waitFor(() => {
      expect(session.models).toEqual(['opus']);
      expect(notices().map((n) => n.config?.model)).toEqual([{ from: t.agent.model, to: 'opus' }]);
    });
    host.supervisor.close();
    await t.launcher.shutdown('test over');
  });
});

describe('HandoffScheduler', () => {
  it('asks a large, idle chat for one handoff per idle period, before its cache expires', async () => {
    const t = await setup();
    await t.useCases.settings.updateSettings({ coldContextTokens: 1_000 });
    const agentNow = async () => {
      const agent = await t.repos.agents.findById(t.agent.id);
      if (!agent) throw new Error('missing agent');
      return agent;
    };
    const minutes = (from: string | null, n: number) =>
      toTimestamp(new Date(Date.parse(from ?? '') + n * 60_000));
    let now = toTimestamp(new Date());
    const schedulerOf = (host: Awaited<ReturnType<typeof t.startHost>>) =>
      new HandoffScheduler({
        repos: t.repos,
        clock: { now: () => now },
        handoff: (id, input) => host.supervisor.handoff(id, input),
        slotFree: () => true,
        logger,
      });
    const turnDone = async (sends: number, reply: string) => {
      await vi.waitFor(() => {
        expect(t.runtime.sessions[0]?.sent).toHaveLength(sends);
      });
      const session = t.runtime.sessions[0];
      session?.emit(
        { type: 'session', sessionId: 'sess-1' },
        {
          type: 'entry',
          entry: { id: `a:${String(sends)}` as EntryId, kind: 'assistant_text', text: reply },
        },
      );
      session?.endTurn();
      await vi.waitFor(async () => {
        expect((await agentNow()).status).toBe('idle');
        expect((await agentNow()).lastActivityAt).not.toBeNull();
      });
      return agentNow();
    };

    const first = await t.startHost();
    await first.supervisor.sendMessage(t.agent.id, {
      messageId: newMessageId(),
      text: 'fix the parser',
      source: 'user',
      attachments: [],
    });
    const worked = await turnDone(1, 'fixed');
    now = minutes(worked.lastActivityAt, 49);
    expect(await schedulerOf(first).sweep()).toBe(false);

    // A restarted host finds the chat due from the database.
    first.supervisor.close();
    const second = await t.startHost();
    const scheduler = schedulerOf(second);
    now = minutes(worked.lastActivityAt, 51);
    expect(await scheduler.sweep()).toBe(true);
    const handedOff = await turnDone(2, 'HANDOFF');
    expect(t.runtime.sessions[0]?.sent[1]).toBe(DEFAULT_HANDOFF_INSTRUCTION);
    expect(handoffWritten(handedOff)).toBe(true);
    expect(handedOff.handoff?.afterActivityAt).toBe(worked.lastActivityAt);
    const marks = await t.repos.marks.listByAgent(t.agent.id);
    const messages = marks.filter((m) => m.kind === 'user_message');
    expect(messages.map((m) => m.data['handoff'])).toEqual([false, true]);

    // The handoff turn itself does not re-arm it.
    now = minutes(handedOff.lastActivityAt, 51);
    expect(await scheduler.sweep()).toBe(false);

    // A message from the user does, but never once the cache has expired.
    await second.supervisor.sendMessage(t.agent.id, {
      messageId: newMessageId(),
      text: 'one more thing',
      source: 'user',
      attachments: [],
    });
    const again = await turnDone(3, 'done');
    expect(isHandoffTurn(again)).toBe(false);
    now = minutes(again.lastActivityAt, 56);
    expect(await scheduler.sweep()).toBe(false);
    now = minutes(again.lastActivityAt, 51);
    await t.useCases.settings.updateSettings({ autoHandoff: false });
    expect(await scheduler.sweep()).toBe(false);
    await t.useCases.settings.updateSettings({ autoHandoff: true });
    expect(await scheduler.sweep()).toBe(true);

    second.supervisor.close();
    await t.launcher.shutdown('test over');
  });

  it('hands off only the main chat of a switch, once; when that fails its next turn starts fresh', async () => {
    const t = await setup();
    await t.useCases.settings.updateSettings({ autoHandoff: false });
    const { task } = await t.useCases.tasks.createTask(
      t.agent.projectId,
      { id: newTaskId(), title: 'Fix the parser' },
      'owner',
    );
    const { task: child } = await t.useCases.tasks.createTask(
      t.agent.projectId,
      { id: newTaskId(), title: 'Sub-task', parentId: task.id },
      'owner',
    );
    await db.updateTable('agents').set({ task_id: task.id }).where('id', '=', t.agent.id).execute();
    const host = await t.startHost();
    await host.supervisor.sendMessage(t.agent.id, {
      messageId: newMessageId(),
      text: 'fix the parser',
      source: 'user',
      attachments: [],
    });
    await vi.waitFor(() => {
      expect(t.runtime.sessions[0]?.sent).toHaveLength(1);
    });
    t.runtime.sessions[0]?.emit({ type: 'session', sessionId: 'sess-1' });
    t.runtime.sessions[0]?.endTurn();
    await vi.waitFor(async () => {
      expect((await t.repos.agents.findById(t.agent.id))?.status).toBe('idle');
    });
    // Two more large, idle chats in the sub-task.
    const others: AgentId[] = [];
    for (const n of [1, 2]) {
      const { agent } = await t.useCases.agents.createAgent(t.agent.projectId, {
        agentId: newAgentId(),
        account: undefined,
      });
      await db
        .updateTable('agents')
        .set({
          task_id: child.id,
          claude_session_id: `sess-other-${String(n)}`,
          last_activity_at: new Date().toISOString(),
        })
        .where('id', '=', agent.id)
        .execute();
      others.push(agent.id);
    }
    await db
      .updateTable('agents')
      .set({ context_used_tokens: 120_000, context_max_tokens: 200_000 })
      .execute();
    const { plan } = await t.useCases.taskSessions.switchAccount(task.id, {
      id: crypto.randomUUID(),
      account: 'b',
      handoffAboveTokens: 80_000,
    });
    expect(plan).toMatchObject({ handOff: [t.agent.id], fresh: others });

    // A worker that cannot start: the chat is not asked again.
    const unavailable = vi.fn(() => Promise.resolve('unavailable' as const));
    const down = new HandoffScheduler({
      repos: t.repos,
      clock: systemClock,
      handoff: unavailable,
      slotFree: () => true,
      logger,
    });
    expect(await down.sweep()).toBe(false);
    expect(await down.sweep()).toBe(false);
    expect(unavailable).toHaveBeenCalledTimes(1);

    const handoff = vi.fn((id: AgentId, input: WorkerHandoffInput) =>
      host.supervisor.handoff(id, input),
    );
    const scheduler = new HandoffScheduler({
      repos: t.repos,
      clock: systemClock,
      handoff,
      slotFree: () => true,
      logger,
    });
    expect(await scheduler.sweep()).toBe(true);
    const session = t.runtime.sessions[0];
    await vi.waitFor(() => {
      expect(session?.sent).toHaveLength(2);
    });
    // The handoff turn fails: it is not asked again, and no other chat is.
    session?.endTurn(true);
    await vi.waitFor(async () => {
      expect((await t.repos.agents.findById(t.agent.id))?.status).toBe('idle');
    });
    expect(await scheduler.sweep()).toBe(false);
    expect(handoff).toHaveBeenCalledTimes(1);
    expect(t.runtime.sessions).toHaveLength(1);

    // The owner's next message starts a new conversation on b, with a summary.
    await host.supervisor.sendMessage(t.agent.id, {
      messageId: newMessageId(),
      text: 'go on',
      source: 'user',
      attachments: [],
    });
    await vi.waitFor(() => {
      expect(t.runtime.sessions[1]?.sent).toHaveLength(1);
    });
    const fresh = t.runtime.sessions[1];
    expect(fresh?.spec.resume).toBeNull();
    expect(fresh?.sent[0]).toMatch(/^<restored_chat [\s\S]*\n\ngo on$/);

    host.supervisor.close();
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

describe('automatic account', () => {
  const inHours = (h: number) => toTimestamp(new Date(Date.now() + h * 3600_000));
  const window = (usedPercent: number, resetsAt: string) => ({
    usedPercent,
    resetsAt: resetsAt as ReturnType<typeof toTimestamp>,
    burnPerHour: null,
    burnMinutes: null,
    runsOutAt: null,
  });
  const LABELED: Account[] = [
    { name: 'a', label: 'A', identity: 'a@example.test', signedIn: true, active: true },
    { name: 'c', label: 'C', identity: 'c@example.test', signedIn: true, active: false },
    { name: 'd', label: 'D', identity: 'd@example.test', signedIn: true, active: false },
  ];
  /** Weekly resets: a's week ends first, then c's, then d's, so they are used in that order. */
  const WEEK_ENDS: Record<string, number> = { a: 24, c: 48, d: 72 };

  /**
   * A host whose supervisor asks an `AutoAccount` before each turn and on each limit; `weekly`
   * is each account's weekly use. The test's chat runs on account a. Readings are taken
   * `readAt`; a refresh takes new ones now.
   */
  const autoSetup = async (
    start: Record<string, number>,
    context = 1_000,
    machine?: { accounts: Account[]; quota: AccountQuota[] | null },
  ) => {
    const t = await setup();
    const weekly = { ...start };
    const readAt = { value: toTimestamp(new Date()) };
    const quota = (): AccountQuota[] =>
      LABELED.map((a) => ({
        account: a.name,
        accountUuid: `uuid-${a.name}`,
        identity: a.identity,
        reading: {
          readAt: readAt.value,
          fiveHour: window(0, inHours(3)),
          weekly: window(weekly[a.name] ?? 0, inHours(WEEK_ENDS[a.name] ?? 96)),
        },
      }));
    const onMachine = { value: false };
    const accounts = { value: LABELED };
    const refresh = vi.fn(() => {
      readAt.value = toTimestamp(new Date());
      return Promise.resolve();
    });
    const started: { host?: Awaited<ReturnType<typeof t.startHost>> } = {};
    const supervisor = () => {
      if (!started.host) throw new Error('no host yet');
      return started.host.supervisor;
    };
    const auto = new AutoAccount({
      repos: {
        agents: t.repos.agents,
        tasks: t.repos.tasks,
        projects: {
          findById: async (id) => {
            const project = await t.repos.projects.findById(id);
            return project && (onMachine.value ? { ...project, machineId: 'm1' } : project);
          },
        },
      },
      settings: {
        getSettings: () => t.useCases.settings.getSettings(),
        listAccounts: () => Promise.resolve(accounts.value),
        listQuota: () => Promise.resolve({ quota: quota(), refreshing: false }),
      },
      autoAccount: t.useCases.autoAccount,
      quota: { refresh },
      ...(machine && {
        machines: {
          online: () => Promise.resolve(['m1']),
          accounts: () => Promise.resolve(machine.accounts),
          quota: () => Promise.resolve(machine.quota),
          forget: () => undefined,
        },
      }),
      supervisor: {
        sendMessage: (id, input) => supervisor().sendMessage(id, input),
        reloadConfig: (id, input) => supervisor().reloadConfig(id, input),
      },
      clock: systemClock,
      logger,
    });
    const limits: Promise<void>[] = [];
    const host = await t.startHost(undefined, undefined, {
      beforeTurn: (id) => auto.beforeTurn(id),
      onTurnLimit: (id, resetsAt, ranOn) => {
        const done = auto.onTurnLimit(id, resetsAt, ranOn);
        limits.push(done);
        return done;
      },
    });
    started.host = host;
    const now = toTimestamp(new Date());
    await t.repos.agents.updateConfig(t.agent.id, { ...t.agent, account: 'a' }, now);
    await t.repos.agents.updateRuntime(
      t.agent.id,
      { ...t.agent, context: { usedTokens: context, maxTokens: 1_000_000 } },
      now,
    );
    const agentNow = async (): Promise<Agent> => {
      const agent = await t.repos.agents.findById(t.agent.id);
      if (!agent) throw new Error('missing agent');
      return agent;
    };
    const notices = () =>
      host.events.flatMap(({ event }) =>
        event.type === 'agent.entry' && event.entry.kind === 'notice' ? [event.entry.text] : [],
      );
    const send = (text: string) =>
      supervisor().sendMessage(t.agent.id, {
        messageId: newMessageId(),
        text,
        source: 'user',
        attachments: [],
      });
    const done = async () => {
      supervisor().close();
      await t.launcher.shutdown('test over');
    };
    return {
      t,
      auto,
      host,
      weekly,
      readAt,
      onMachine,
      accounts,
      refresh,
      limits,
      agentNow,
      notices,
      send,
      done,
    };
  };

  it.each([
    ['resumes a small chat', 1_000, null],
    ['starts a large chat fresh', 300_000, { from: 'a', handOff: false }],
  ] as const)(
    'moves a chat off a full account before its turn: %s',
    async (_, context, freshStart) => {
      const a = await autoSetup({ a: 99.5, c: 10 }, context);
      await a.send('hi');
      expect(await a.agentNow()).toMatchObject({ account: 'c', freshStart });
      expect(a.notices()[0]).toBe(
        'Moved to account c@example.test: account a@example.test reached its weekly limit.',
      );
      // A fresh start sends a summary of the earlier conversation ahead of the message.
      await vi.waitFor(() => {
        expect(a.t.runtime.sessions[0]?.sent[0]?.endsWith('hi')).toBe(true);
      });
      await a.done();
    },
  );

  it('never moves a chat to an account whose login is unknown', async () => {
    const a = await autoSetup({ a: 99.5, c: 10, d: 10 });
    a.accounts.value = LABELED.map((x) => (x.name === 'c' ? { ...x, identity: null } : x));
    await a.auto.beforeTurn(a.t.agent.id);
    expect((await a.agentNow()).account).toBe('d');
    await a.done();
  });

  it('leaves alone a chat whose account is usable, a running chat and a chat on a machine', async () => {
    const a = await autoSetup({ a: 97, c: 10 });
    await a.auto.beforeTurn(a.t.agent.id);
    expect((await a.agentNow()).account).toBe('a');

    a.weekly['a'] = 99.5;
    const agent = await a.agentNow();
    const now = toTimestamp(new Date());
    await a.t.repos.agents.updateRuntime(agent.id, { ...agent, status: 'running' }, now);
    await a.auto.beforeTurn(agent.id);
    expect((await a.agentNow()).account).toBe('a');

    await a.t.repos.agents.updateRuntime(agent.id, { ...agent, status: 'idle' }, now);
    a.onMachine.value = true;
    await a.auto.beforeTurn(agent.id);
    expect((await a.agentNow()).account).toBe('a');
    expect(a.notices()).toEqual([]);
    await a.done();
  });

  /** Ends the latest session's turn at the usage limit and waits for the host to act on it. */
  const failAtLimit = async (a: Awaited<ReturnType<typeof autoSetup>>, sessions: number) => {
    await vi.waitFor(() => {
      expect(a.t.runtime.sessions[sessions - 1]?.sent).toHaveLength(1);
    });
    a.t.runtime.sessions[sessions - 1]?.emit(
      { type: 'limit', resetsAt: null },
      { type: 'turn_end', entry: turnResult(true) },
    );
    await vi.waitFor(() => {
      expect(a.limits).toHaveLength(sessions);
    });
    await a.limits[sessions - 1];
  };
  const continued = (from: string, to: string) =>
    new RegExp(
      `^Automatic message, not from the owner: your last turn stopped at the usage limit of ` +
        `account ${from}, and this chat has moved to account ${to}\\.`,
    );

  describe('on a paired machine', () => {
    /** m1 has the hub's logins a, c and d under its own names z, x and y, and no readings. */
    const M1: Account[] = [
      { name: 'z', label: 'z', identity: 'a@example.test', signedIn: true, active: true },
      { name: 'x', label: 'x', identity: 'c@example.test', signedIn: true, active: false },
      { name: 'y', label: 'y', identity: 'd@example.test', signedIn: true, active: false },
    ];

    it('picks the soonest-reset login among its own, by any computer’s reading of it', async () => {
      const own: AccountQuota[] = [
        {
          account: 'w',
          accountUuid: 'uuid-w',
          identity: 'e@example.test',
          reading: {
            readAt: toTimestamp(new Date()),
            fiveHour: null,
            weekly: window(5, inHours(12)),
          },
        },
      ];
      const a = await autoSetup({ a: 99.5, c: 10, d: 10 }, 1_000, { accounts: M1, quota: [] });
      a.auto.start();
      await a.auto.close();
      // a is full; c's week ends before d's. The hub's own default is c too.
      let settings = await a.t.useCases.settings.getSettings();
      expect(settings.machineAccounts).toEqual({ m1: 'x' });
      expect(settings.defaultAccount).toBe('c');

      // A login only the machine has, read only there, whose week ends first.
      const b = await autoSetup({ a: 99.5, c: 10, d: 10 }, 1_000, {
        accounts: [
          ...M1,
          { name: 'w', label: 'w', identity: 'e@example.test', signedIn: true, active: false },
        ],
        quota: own,
      });
      b.auto.start();
      await b.auto.close();
      settings = await b.t.useCases.settings.getSettings();
      expect(settings.machineAccounts).toEqual({ m1: 'w' });
      await a.done();
      await b.done();
    });

    it.each([
      ['resumes a small chat', 1_000, null],
      ['starts a large chat fresh', 300_000, { from: 'z', handOff: false }],
    ] as const)(
      'moves a chat off a full login at its next turn: %s',
      async (_, context, freshStart) => {
        const a = await autoSetup({ a: 99.5, c: 10, d: 10 }, context, {
          accounts: M1,
          quota: [],
        });
        a.onMachine.value = true;
        const agent = await a.agentNow();
        await a.t.repos.agents.updateConfig(agent.id, { ...agent, account: 'z' }, agent.updatedAt);
        await a.send('hi');
        expect(await a.agentNow()).toMatchObject({ account: 'x', freshStart });
        expect(a.notices()[0]).toBe(
          'Moved to account c@example.test: account a@example.test reached its weekly limit.',
        );
        await a.done();
      },
    );

    it('resumes a large chat on a machine whose release cannot report a fresh start', async () => {
      const a = await autoSetup({ a: 99.5, c: 10, d: 10 }, 300_000, { accounts: M1, quota: null });
      a.onMachine.value = true;
      const agent = await a.agentNow();
      await a.t.repos.agents.updateConfig(agent.id, { ...agent, account: 'z' }, agent.updatedAt);
      await a.auto.beforeTurn(agent.id);
      expect(await a.agentNow()).toMatchObject({ account: 'x', freshStart: null });
      await a.done();
    });
  });

  it('continues a turn that stopped at the usage limit on another account, then the next', async () => {
    const a = await autoSetup({ a: 50, c: 10, d: 10 });
    // Old readings: the host refreshes them first. The new one, taken just after the limit,
    // shows a under it; a still counts as limited.
    a.readAt.value = toTimestamp(new Date(Date.now() - 10 * 60_000));
    await a.send('hi');
    await failAtLimit(a, 1);
    expect(a.refresh).toHaveBeenCalledOnce();
    expect((await a.t.useCases.settings.getSettings()).defaultAccount).toBe('c');
    expect((await a.agentNow()).account).toBe('c');
    await vi.waitFor(() => {
      expect(a.t.runtime.sessions[1]?.sent[0]).toMatch(
        continued('a@example.test', 'c@example.test'),
      );
    });
    expect(a.notices()).toContain(
      'Moved to account c@example.test: account a@example.test reached its usage limit.',
    );

    // The continued turn stops at c's limit too: on to d.
    await failAtLimit(a, 2);
    expect((await a.agentNow()).account).toBe('d');
    await vi.waitFor(() => {
      expect(a.t.runtime.sessions[2]?.sent[0]).toMatch(
        continued('c@example.test', 'd@example.test'),
      );
    });

    // And at d's: no account is left, so the chat stays and waits.
    await failAtLimit(a, 3);
    expect((await a.agentNow()).account).toBe('d');
    expect(a.t.runtime.sessions.flatMap((x) => x.sent)).toHaveLength(3);
    await a.done();
  });

  it('counts a limit against the account the turn ran on, not one the chat changed to meanwhile', async () => {
    const a = await autoSetup({ a: 50, c: 10, d: 10 });
    await a.send('hi');
    await vi.waitFor(() => {
      expect(a.t.runtime.sessions[0]?.sent).toHaveLength(1);
    });
    const before = await a.agentNow();
    const after = { ...before, account: 'd' };
    await a.t.repos.agents.updateConfig(before.id, after, before.updatedAt);
    await a.host.supervisor.reloadConfig(before.id, { before, after });
    await failAtLimit(a, 1);
    // It goes on where the owner put it, and stays there at the next turn.
    await vi.waitFor(() => {
      expect(a.t.runtime.sessions[1]?.sent[0]).toMatch(
        continued('a@example.test', 'd@example.test'),
      );
    });
    a.t.runtime.sessions[1]?.endTurn();
    await vi.waitFor(async () => {
      expect((await a.agentNow()).status).toBe('idle');
    });
    await a.auto.beforeTurn(before.id);
    expect((await a.agentNow()).account).toBe('d');
    expect((await a.t.useCases.settings.getSettings()).defaultAccount).toBe('c');
    await a.done();
  });

  it('tells by the readings whose limit it was when the worker does not say', async () => {
    const a = await autoSetup({ a: 97, c: 10 });
    const before = await a.agentNow();
    await a.t.repos.agents.updateConfig(before.id, { ...before, account: 'c' }, before.updatedAt);
    // a's week ends in 24 hours, c's in 48.
    await a.auto.onTurnLimit(before.id, inHours(24));
    await a.auto.beforeTurn(before.id);
    expect((await a.agentNow()).account).toBe('c');
    await a.done();
  });

  it('continues a turn the session started by itself that stopped at the usage limit', async () => {
    const a = await autoSetup({ a: 50, c: 10, d: 10 });
    await a.send('hi');
    await vi.waitFor(() => {
      expect(a.t.runtime.sessions[0]?.sent).toHaveLength(1);
    });
    a.t.runtime.sessions[0]?.endTurn();
    await vi.waitFor(async () => {
      expect((await a.agentNow()).status).toBe('idle');
    });
    // A background task's notice wakes the session, and that turn hits the limit.
    a.t.runtime.sessions[0]?.emit(
      { type: 'busy', busy: true },
      { type: 'limit', resetsAt: null },
      { type: 'turn_end', entry: turnResult(true) },
      { type: 'busy', busy: false },
    );
    await vi.waitFor(() => {
      expect(a.limits).toHaveLength(1);
    });
    await a.limits[0];
    expect((await a.agentNow()).account).toBe('c');
    await vi.waitFor(() => {
      expect(a.t.runtime.sessions[1]?.sent[0]).toMatch(
        continued('a@example.test', 'c@example.test'),
      );
    });
    await a.done();
  });

  it('continues an idle task session stalled at the usage limit once its account is full', async () => {
    const a = await autoSetup({ a: 50, c: 10 });
    const { task } = await a.t.useCases.tasks.createTask(
      a.t.agent.projectId,
      { id: newTaskId(), title: 'Fix the parser' },
      'owner',
    );
    const stall = { reason: 'usage_limit', at: inHours(0), detail: null, resetsAt: inHours(24) };
    await db
      .updateTable('agents')
      .set({ task_id: task.id })
      .where('id', '=', a.t.agent.id)
      .execute();
    await db
      .updateTable('tasks')
      .set({ stall: JSON.stringify(stall) })
      .where('id', '=', task.id)
      .execute();
    // The host restarted since the limit: only the stall says a is limited.
    a.auto.start();
    await a.auto.close();
    expect((await a.agentNow()).account).toBe('c');
    await vi.waitFor(() => {
      expect(a.t.runtime.sessions[0]?.sent[0]).toMatch(
        continued('a@example.test', 'c@example.test'),
      );
    });
    await a.done();
  });

  it('does not retry a turn at the limit when no other account is usable', async () => {
    const a = await autoSetup({ a: 50, c: 99, d: 99 });
    await a.send('hi');
    await failAtLimit(a, 1);
    expect((await a.agentNow()).account).toBe('a');
    expect(a.t.runtime.sessions.flatMap((x) => x.sent)).toEqual(['hi']);
    await a.done();
  });

  it('drops a switch’s pending handoff on an account that became full: the chat starts fresh', async () => {
    const a = await autoSetup({ a: 99.5, c: 10 });
    const { task } = await a.t.useCases.tasks.createTask(
      a.t.agent.projectId,
      { id: newTaskId(), title: 'Fix the parser' },
      'owner',
    );
    await db
      .updateTable('agents')
      .set({
        task_id: task.id,
        account: 'c',
        claude_session_id: 'sess-1',
        last_activity_at: new Date().toISOString(),
      })
      .where('id', '=', a.t.agent.id)
      .execute();
    const now = toTimestamp(new Date());
    await a.t.repos.agents.setFreshStart(a.t.agent.id, { from: 'a', handOff: true }, now);
    const handoff = vi.fn(() => Promise.resolve('queued' as const));
    const scheduler = new HandoffScheduler({
      repos: a.t.repos,
      clock: systemClock,
      handoff,
      slotFree: () => true,
      handoffAccountFull: (agent) => a.auto.handoffAccountFull(agent),
      dropSwitchHandoff: (id) => a.t.useCases.autoAccount.dropSwitchHandoff(id),
      logger,
    });
    await scheduler.sweep();
    expect(handoff).not.toHaveBeenCalled();
    expect((await a.agentNow()).freshStart).toEqual({ from: 'a', handOff: false });
    await a.done();
  });
});
