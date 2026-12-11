import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeUseCases,
  NodeFileSystem,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import {
  FALLBACK_MODELS,
  newAgentId,
  newItemId,
  newMessageId,
  newWorkspaceId,
} from '@modelboard/shared';
import type {
  Agent,
  AgentId,
  EntryId,
  HostEvent,
  PermissionRequestId,
  Timestamp,
} from '@modelboard/shared';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostEventBus } from '../src/link/event-bus.ts';
import type {
  AgentRuntime,
  PermissionAnswer,
  RuntimeOutput,
  RuntimeSession,
  SessionHooks,
  SessionSpec,
  TurnResultContent,
} from '../src/runtime/agent-runtime.ts';
import { AgentRecords } from '../src/sessions/agent-records.ts';
import { PermissionBroker } from '../src/sessions/permission-broker.ts';
import { SessionManager } from '../src/sessions/session-manager.ts';
import { transcriptPath } from '../src/sessions/transcripts.ts';
import { TurnSlots } from '../src/sessions/turn-slots.ts';

class FakeSession implements RuntimeSession {
  readonly sent: string[] = [];
  closed = false;
  interrupted = 0;
  models: string[] = [];

  constructor(
    readonly spec: SessionSpec,
    readonly hooks: SessionHooks,
  ) {}

  send(text: string): void {
    this.sent.push(text);
  }
  emit(...outputs: RuntimeOutput[]): void {
    for (const o of outputs) this.hooks.onOutput(o);
  }
  endTurn(isError = false): void {
    this.emit({ type: 'turn_end', entry: turnResult(isError) });
  }
  interrupt(): Promise<void> {
    this.interrupted++;
    this.endTurn(true);
    return Promise.resolve();
  }
  setModel(model: string): Promise<void> {
    this.models.push(model);
    return Promise.resolve();
  }
  contextUsage() {
    return Promise.resolve({ usedTokens: 1234, maxTokens: 200_000 });
  }
  close(): void {
    this.closed = true;
    this.hooks.onEnd(null);
  }
}

class FakeRuntime implements AgentRuntime {
  readonly sessions: FakeSession[] = [];
  openSession(spec: SessionSpec, hooks: SessionHooks): RuntimeSession {
    const session = new FakeSession(spec, hooks);
    this.sessions.push(session);
    return session;
  }
  listModels() {
    return Promise.resolve([...FALLBACK_MODELS]);
  }
}

let turnIds = 0;
const turnResult = (isError: boolean): TurnResultContent => ({
  id: `turn-${String(++turnIds)}` as EntryId,
  kind: 'turn_result',
  durationMs: 10,
  isError,
  stopReason: null,
  error: isError ? 'stopped' : null,
  usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
  costUsd: 0.5,
});

let home: string;
let db: ReturnType<typeof createDatabase>;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'modelboard-host-'));
  mkdirSync(join(home, 'proj'));
  mkdirSync(join(home, 'acct-b'));
  db = createDatabase(':memory:');
});

afterEach(async () => {
  await db.destroy();
  rmSync(home, { recursive: true, force: true });
});

const setup = async (maxRunning = 6) => {
  await runMigrations(db);
  const repos = createRepositories(db);
  const bus = new HostEventBus();
  const events: HostEvent[] = [];
  bus.subscribe((e) => events.push(e));
  const accounts = {
    list: () => Promise.resolve([{ name: 'b', label: 'b', identity: null, active: false }]),
    configDir: () => Promise.resolve(join(home, 'acct-b')),
  };
  const useCases = makeUseCases({
    repos,
    tx: new KyselyTransactionRunner(db),
    clock: systemClock,
    events: bus,
    fs: new NodeFileSystem(home),
    accounts,
  });
  const runtime = new FakeRuntime();
  const records = new AgentRecords(repos, bus, systemClock);
  const logger = pino({ level: 'silent' });
  const manager = new SessionManager({
    runtime,
    records,
    broker: new PermissionBroker(records, logger),
    repos,
    accounts,
    slots: new TurnSlots(maxRunning),
    clock: systemClock,
    logger,
    idleTimeoutMs: 60_000,
    defaultConfigDir: join(home, '.claude'),
    systemPromptAppend: 'note',
    toolsFor: () => [],
  });
  const { workspace } = await useCases.workspaces.openWorkspace({
    id: newWorkspaceId(),
    path: join(home, 'proj'),
  });
  const newAgent = async (): Promise<Agent> =>
    (
      await useCases.agents.createAgent(workspace.id, {
        agentId: newAgentId(),
        itemId: newItemId(),
        x: 0,
        y: 0,
        account: undefined,
      })
    ).agent;
  const agentOf = async (id: AgentId) => {
    const agent = await repos.agents.findById(id);
    if (!agent) throw new Error('missing agent');
    return agent;
  };
  const entriesOf = (id: AgentId) => repos.entries.listAfter(id, 0, 500);
  const send = (id: AgentId, text: string, messageId = newMessageId()) =>
    manager.sendMessage(id, { messageId, text, source: 'user' });
  const statusIs = async (id: AgentId, status: Agent['status']) => {
    await vi.waitFor(async () => {
      expect((await agentOf(id)).status).toBe(status);
    });
  };
  /** Waits until session `index` has been sent `sends` turns. */
  const turnSent = async (index: number, sends = 1): Promise<FakeSession> => {
    await vi.waitFor(() => {
      expect(runtime.sessions[index]?.sent.length ?? 0).toBeGreaterThanOrEqual(sends);
    });
    const session = runtime.sessions[index];
    if (!session) throw new Error('no session');
    return session;
  };
  return {
    turnSent,
    repos,
    useCases,
    runtime,
    manager,
    events,
    workspace,
    newAgent,
    agentOf,
    entriesOf,
    send,
    statusIs,
  };
};

describe('SessionManager', () => {
  it('runs a turn: stores the message and output, then records usage and context', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    const messageId = newMessageId();
    await t.send(agent.id, 'hi', messageId);
    const session = await t.turnSent(0);
    await t.statusIs(agent.id, 'running');
    expect(session.sent).toEqual(['hi']);
    expect(session.spec).toMatchObject({ cwd: join(home, 'proj'), resume: null, configDir: null });

    session.emit(
      { type: 'session', sessionId: 'sess-1' },
      { type: 'delta', entryId: 'm:0' as EntryId, kind: 'text', text: 'Hel' },
      { type: 'entry', entry: { id: 'm:0' as EntryId, kind: 'assistant_text', text: 'Hello' } },
    );
    session.endTurn();
    await t.statusIs(agent.id, 'idle');

    const stored = await t.agentOf(agent.id);
    expect(stored).toMatchObject({
      claudeSessionId: 'sess-1',
      usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.5 },
      context: { usedTokens: 1234, maxTokens: 200_000 },
    });
    expect(stored.lastActivityAt).not.toBeNull();
    expect((await t.entriesOf(agent.id)).map((e) => e.kind)).toEqual([
      'user_message',
      'assistant_text',
      'turn_result',
    ]);
    expect(t.events.some((e) => e.event.type === 'agent.delta')).toBe(true);

    // A retried message is stored and sent once.
    await t.send(agent.id, 'hi', messageId);
    expect(session.sent).toEqual(['hi']);
    expect(await t.entriesOf(agent.id)).toHaveLength(3);
  });

  it('sends messages that arrive mid-turn as the next turn and queues past the limit', async () => {
    const t = await setup(1);
    const a = await t.newAgent();
    const b = await t.newAgent();
    await t.send(a.id, 'one');
    const sessionA = await t.turnSent(0);
    await t.send(a.id, 'two');
    await t.send(a.id, 'three');
    await t.send(b.id, 'b1');
    await t.statusIs(b.id, 'queued');

    sessionA.endTurn();
    const sessionB = await t.turnSent(1);
    await t.statusIs(a.id, 'queued');
    sessionB.endTurn();
    await t.turnSent(0, 2);
    await t.statusIs(a.id, 'running');
    expect(sessionA.sent).toEqual(['one', 'two\n\nthree']);
  });

  it('holds an escalated tool call until the owner decides', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    await t.send(agent.id, 'run ls');
    const session = await t.turnSent(0);
    const answer: Promise<PermissionAnswer> = session.spec.canUseTool({
      toolName: 'Bash',
      input: { command: 'ls' },
      title: 'Claude wants to run ls',
      reason: null,
      signal: new AbortController().signal,
    });
    await t.statusIs(agent.id, 'awaiting_permission');
    const request = (await t.entriesOf(agent.id)).find((e) => e.kind === 'permission_request');
    if (request?.kind !== 'permission_request') throw new Error('no request');
    expect(request).toMatchObject({ toolName: 'Bash', decision: 'pending' });

    expect(t.manager.decidePermission(agent.id, 'nope' as PermissionRequestId, 'allow')).toBe(
      false,
    );
    expect(t.manager.decidePermission(agent.id, request.requestId, 'allow')).toBe(true);
    await expect(answer).resolves.toEqual({ behavior: 'allow' });
    await t.statusIs(agent.id, 'running');
    await vi.waitFor(async () => {
      expect(await t.repos.entries.findById(request.id)).toMatchObject({ decision: 'allowed' });
    });
  });

  it('interrupts a running turn and drops queued messages', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    await t.send(agent.id, 'long task');
    await t.turnSent(0);
    await t.send(agent.id, 'later');
    await t.manager.interrupt(agent.id);
    await t.statusIs(agent.id, 'idle');
    expect(t.runtime.sessions[0]?.interrupted).toBe(1);
    expect(t.runtime.sessions[0]?.sent).toEqual(['long task']);
    const notices = (await t.entriesOf(agent.id)).filter((e) => e.kind === 'notice');
    expect(notices).toMatchObject([{ text: 'Interrupted. 1 queued message not sent.' }]);
  });

  it('switches model live and resumes in the new account after an account change', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    await t.send(agent.id, 'first');
    const first = await t.turnSent(0);
    first.emit({ type: 'session', sessionId: 'sess-1' });
    first.endTurn();
    await t.statusIs(agent.id, 'idle');
    // The CLI wrote the transcript under the default config dir.
    const original = transcriptPath(join(home, '.claude'), join(home, 'proj'), 'sess-1');
    mkdirSync(dirname(original), { recursive: true });
    writeFileSync(original, '{}\n');

    const now = new Date().toISOString() as Timestamp;
    await t.repos.agents.updateConfig(agent.id, { ...agent, model: 'opus' }, now);
    await t.manager.reloadConfig(agent.id);
    expect(first.models).toEqual(['opus']);
    expect(first.closed).toBe(false);

    await t.repos.agents.updateConfig(agent.id, { ...agent, model: 'opus', account: 'b' }, now);
    await t.manager.reloadConfig(agent.id);
    expect(first.closed).toBe(true);

    await t.send(agent.id, 'second');
    expect((await t.turnSent(1)).spec).toMatchObject({
      model: 'opus',
      resume: 'sess-1',
      configDir: join(home, 'acct-b'),
    });
    expect(existsSync(transcriptPath(join(home, 'acct-b'), join(home, 'proj'), 'sess-1'))).toBe(
      true,
    );
  });

  it('resets agents a stopped host left mid-turn', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    const now = new Date().toISOString() as Timestamp;
    await t.repos.agents.updateRuntime(agent.id, { ...agent, status: 'awaiting_permission' }, now);
    await t.repos.entries.upsert({
      id: 'p1' as EntryId,
      agentId: agent.id,
      createdAt: now,
      kind: 'permission_request',
      requestId: 'p1' as PermissionRequestId,
      toolName: 'Bash',
      input: {},
      title: null,
      reason: null,
      decision: 'pending',
    });
    expect(await t.manager.recover()).toBe(1);
    expect((await t.agentOf(agent.id)).status).toBe('idle');
    const entries = await t.entriesOf(agent.id);
    expect(entries).toMatchObject([
      { kind: 'permission_request', decision: 'denied' },
      { kind: 'notice', text: 'Interrupted: agent host restarted.' },
    ]);
  });
});
