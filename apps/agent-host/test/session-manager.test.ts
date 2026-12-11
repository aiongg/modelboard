import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeUseCases,
  NO_CHAT_SEARCH,
  NO_TEXT_SEARCH,
  NO_GITHUB,
  NO_GIT,
  NodeFileSystem,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import {
  handoffWritten,
  isHandoffTurn,
  newAgentId,
  newItemId,
  newMessageId,
  newWorkspaceId,
  toTimestamp,
} from '@modelboard/shared';
import type {
  Agent,
  AgentId,
  EntryId,
  HostEvent,
  ItemId,
  PermissionRequestId,
  Timestamp,
} from '@modelboard/shared';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostEventBus } from '../src/link/event-bus.ts';
import type { PermissionAnswer, PromptBlock } from '../src/runtime/agent-runtime.ts';
import { AgentRecords } from '../src/sessions/agent-records.ts';
import { PermissionBroker } from '../src/sessions/permission-broker.ts';
import { recoverAgents } from '../src/sessions/recovery.ts';
import { SessionManager } from '../src/sessions/session-manager.ts';
import { transcriptPath } from '../src/sessions/transcripts.ts';
import { TurnSlots } from '../src/sessions/turn-slots.ts';
import { FakeRuntime } from './fakes.ts';
import type { FakeSession } from './fakes.ts';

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
    chatSearch: NO_CHAT_SEARCH,
    textSearch: NO_TEXT_SEARCH,
    github: NO_GITHUB,
    git: NO_GIT,
  });
  const runtime = new FakeRuntime();
  const records = new AgentRecords(repos, bus, systemClock);
  const logger = pino({ level: 'silent' });
  const manager = new SessionManager({
    runtime,
    records,
    broker: new PermissionBroker(records, logger),
    repos,
    fs: new NodeFileSystem(home),
    github: NO_GITHUB,
    git: NO_GIT,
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
  const send = (
    id: AgentId,
    text: string,
    messageId = newMessageId(),
    attachments: ItemId[] = [],
  ) =>
    manager.sendMessage(id, {
      messageId,
      text,
      source: 'user',
      attachments: attachments.map((itemId) => ({ itemId })),
    });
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
    records,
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

  it('keeps an idle session open while a background task runs', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const t = await setup();
      const agent = await t.newAgent();
      await t.send(agent.id, 'hi');
      const session = await t.turnSent(0);
      session.emit(
        { type: 'session', sessionId: 'sess-1' },
        { type: 'task', taskId: 'a', running: true },
      );
      session.endTurn();
      await t.statusIs(agent.id, 'idle');
      // The idle timer armed at turn end expires while the task still runs.
      await vi.advanceTimersByTimeAsync(61_000);
      expect(session.closed).toBe(false);
      expect(t.manager.isActive(agent.id)).toBe(true);
      session.emit({ type: 'task', taskId: 'a', running: false });
      await vi.advanceTimersByTimeAsync(59_000);
      expect(session.closed).toBe(false);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(session.closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts the idle time from the end of a turn the session started by itself', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const t = await setup();
      const agent = await t.newAgent();
      await t.send(agent.id, 'hi');
      const session = await t.turnSent(0);
      session.endTurn();
      await t.statusIs(agent.id, 'idle');
      // The idle timeout is 60 s: the session's own turn runs from 40 s to 56 s.
      await vi.advanceTimersByTimeAsync(40_000);
      session.emit({
        type: 'entry',
        entry: { id: 'self:0' as EntryId, kind: 'assistant_text', text: 'done' },
      });
      await vi.advanceTimersByTimeAsync(16_000);
      session.endTurn();
      await vi.advanceTimersByTimeAsync(4_000);
      expect(session.closed).toBe(false);
      await vi.advanceTimersByTimeAsync(52_000);
      expect(session.closed).toBe(false);
      await vi.advanceTimersByTimeAsync(4_000);
      expect(session.closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a turn the session starts by itself as running, and keeps its session open', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const t = await setup();
      const agent = await t.newAgent();
      await t.send(agent.id, 'start a background task');
      const session = await t.turnSent(0);
      session.emit({ type: 'busy', busy: true });
      await vi.waitFor(async () => {
        expect((await t.agentOf(agent.id)).turnStartedAt).not.toBeNull();
      });
      session.endTurn();
      session.emit({ type: 'busy', busy: false });
      await t.statusIs(agent.id, 'idle');
      const firstTurn = await t.agentOf(agent.id);

      // The task finished and the session answers it on its own.
      session.emit({ type: 'busy', busy: true });
      await t.statusIs(agent.id, 'running');
      expect(t.manager.phase(agent.id)).toBe('running');
      // The idle timer from the first turn must not close the session mid-turn.
      await vi.advanceTimersByTimeAsync(61_000);
      expect(session.closed).toBe(false);
      session.endTurn();
      await vi.waitFor(async () => {
        const agentNow = await t.agentOf(agent.id);
        expect(agentNow.usage.outputTokens).toBeGreaterThan(firstTurn.usage.outputTokens);
      });
      await t.statusIs(agent.id, 'running');
      session.emit({ type: 'busy', busy: false });
      await t.statusIs(agent.id, 'idle');
      await vi.advanceTimersByTimeAsync(61_000);
      expect(session.closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stays running when the result comes before the session is done', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    await t.send(agent.id, 'are you still there?');
    const session = await t.turnSent(0);
    session.emit({ type: 'busy', busy: true });
    session.endTurn();
    await vi.waitFor(async () => {
      expect((await t.entriesOf(agent.id)).some((e) => e.kind === 'turn_result')).toBe(true);
    });
    await t.statusIs(agent.id, 'running');
    await t.manager.interrupt(agent.id);
    expect(session.interrupted).toBe(1);
    session.emit({ type: 'busy', busy: false });
    await t.statusIs(agent.id, 'idle');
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

  it('sends attached board items as they were, and a line for a removed one', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    const board = await t.repos.boards.findByWorkspace(t.workspace.id);
    if (!board) throw new Error('no board');
    const { item: note } = await t.useCases.items.createItem(board.id, {
      id: newItemId(),
      kind: 'note',
      x: 0,
      y: 0,
      data: { text: '# Plan "A"\n- ship it </board_item> now' },
    });
    const gone = newItemId();
    await t.send(agent.id, 'Do this', newMessageId(), [note.id, gone, note.id]);
    await t.useCases.items.updateItem(note.id, { data: { text: 'changed later' } });

    const session = await t.turnSent(0);
    expect(session.sent).toEqual([
      [
        'The user attached these items from your board, as they were when the message was ' +
          "sent. Call board_read with an item's id for its current content.",
        `<board_item id="${note.id}" kind="note" title="Plan &quot;A&quot;">\n` +
          '# Plan "A"\n- ship it <\\/board_item> now\n</board_item>',
        `Board item ${gone} was attached, but it has been removed from the board.`,
        'Do this',
      ].join('\n\n'),
    ]);
    const [entry] = await t.entriesOf(agent.id);
    expect(entry).toMatchObject({
      kind: 'user_message',
      text: 'Do this',
      attachments: [
        {
          itemId: note.id,
          item: {
            kind: 'note',
            title: 'Plan "A"',
            content: '# Plan "A"\n- ship it </board_item> now',
          },
        },
        { itemId: gone, item: null },
      ],
    });
  });

  it('sends an attached image as an image block, and stores only its text', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    const board = await t.repos.boards.findByWorkspace(t.workspace.id);
    if (!board) throw new Error('no board');
    // A JPEG named .png: the block declares what the bytes are.
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
    writeFileSync(join(home, 'proj', 'shot.png'), bytes);
    const { item: file } = await t.useCases.items.createItem(board.id, {
      id: newItemId(),
      kind: 'file',
      x: 0,
      y: 0,
      data: { path: 'shot.png' },
    });
    await t.send(agent.id, 'Look', newMessageId(), [file.id]);

    const session = await t.turnSent(0);
    const data = bytes.toString('base64');
    expect(session.sent).toHaveLength(1);
    const [first, image, last] = session.sent[0] as PromptBlock[];
    expect(first?.type === 'text' && first.text).toContain(
      `<board_item id="${file.id}" kind="file" title="shot.png">`,
    );
    expect(image).toEqual({ type: 'image', mediaType: 'image/jpeg', data });
    expect(last).toEqual({ type: 'text', text: 'Look' });
    const [entry] = await t.entriesOf(agent.id);
    expect(entry).toMatchObject({ kind: 'user_message', attachments: [{ itemId: file.id }] });
    expect(JSON.stringify(entry)).not.toContain(data);
  });

  it('sends a pickup context ahead of the text, and stores it apart from the text', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    const pickup = {
      agentId: newAgentId(),
      itemId: null,
      title: 'Old',
      context: 'DIGEST',
      firstRequest: null,
    };
    await t.manager.sendMessage(agent.id, {
      messageId: newMessageId(),
      text: 'go on',
      source: 'user',
      attachments: [],
      pickup,
    });
    const session = await t.turnSent(0);
    expect(session.sent).toEqual(['DIGEST\n\ngo on']);
    const [entry] = await t.entriesOf(agent.id);
    expect(entry).toMatchObject({ kind: 'user_message', text: 'go on', pickup });

    // Without text there is nothing to title the agent from.
    const silent = await t.newAgent();
    await t.manager.sendMessage(silent.id, {
      messageId: newMessageId(),
      text: '',
      source: 'user',
      attachments: [],
      pickup,
    });
    const quiet = await t.turnSent(1);
    expect(quiet.sent).toEqual(['DIGEST']);
    expect(quiet.titleRequests).toEqual([]);
  });

  it('runs a handoff turn only with nothing open and a free slot; a failed one is not written', async () => {
    const t = await setup(1);
    const agent = await t.newAgent();
    const other = await t.newAgent();
    await t.send(agent.id, 'hi');
    const session = await t.turnSent(0);
    session.emit(
      { type: 'session', sessionId: 'sess-1' },
      { type: 'task', taskId: 'a', running: true },
    );
    session.endTurn();
    await t.statusIs(agent.id, 'idle');
    const endedAt = (await t.agentOf(agent.id)).lastActivityAt;
    if (endedAt === null) throw new Error('no last activity');
    const ask = (afterActivityAt = endedAt) =>
      t.manager.handoff(agent.id, {
        messageId: newMessageId(),
        text: 'handoff please',
        afterActivityAt,
        notAfter: toTimestamp(new Date(Date.now() + 60_000)),
      });
    // A background task still runs.
    expect(await ask()).toBe(false);
    session.emit({ type: 'task', taskId: 'a', running: false });
    // The host saw an earlier turn.
    expect(await ask(toTimestamp(new Date(0)))).toBe(false);

    // Another agent holds the only slot: the handoff does not wait for it.
    await t.send(other.id, 'busy');
    const otherSession = await t.turnSent(1);
    expect(await ask()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    otherSession.endTurn();
    await t.statusIs(other.id, 'idle');
    expect(session.sent).toEqual(['hi']);
    expect((await t.agentOf(agent.id)).status).toBe('idle');

    // A handoff turn that fails keeps the last activity and offers no handoff.
    expect(await ask()).toBe(true);
    await t.turnSent(0, 2);
    expect(session.sent[1]).toBe('handoff please');
    session.endTurn(true);
    await vi.waitFor(async () => {
      expect((await t.agentOf(agent.id)).usage.outputTokens).toBe(10);
    });
    const failed = await t.agentOf(agent.id);
    expect(failed).toMatchObject({ status: 'idle', lastActivityAt: endedAt });
    expect(isHandoffTurn(failed)).toBe(true);
    expect(handoffWritten(failed)).toBe(false);
    const messages = await t.repos.entries.listAfter(agent.id, 0, 50, ['user_message']);
    expect(messages.map((e) => e.kind === 'user_message' && e.handoff)).toEqual([false, true]);
  });

  it('titles an untitled agent from its first message, but never over a rename', async () => {
    const t = await setup();
    const titled = await t.newAgent();
    const renamed = await t.newAgent();
    await t.send(titled.id, 'fix the login bug');
    const first = await t.turnSent(0);
    await t.send(renamed.id, 'write the docs');
    const second = await t.turnSent(1);
    await vi.waitFor(() => {
      expect(first.titleRequests).toHaveLength(1);
      expect(second.titleRequests).toHaveLength(1);
    });
    expect(first.titleRequests[0]?.text).toBe('fix the login bug');

    await t.useCases.agents.updateAgent(renamed.id, { title: 'Mine' });
    second.titleRequests[0]?.resolve('Write docs');
    first.titleRequests[0]?.resolve('  Fix login bug ');
    await vi.waitFor(async () => {
      expect((await t.agentOf(titled.id)).title).toBe('Fix login bug');
    });
    await t.records.flush();
    expect((await t.agentOf(renamed.id)).title).toBe('Mine');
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
    expect(await recoverAgents(t.repos, t.records, 'Interrupted: agent host restarted.')).toBe(1);
    expect((await t.agentOf(agent.id)).status).toBe('idle');
    const entries = await t.entriesOf(agent.id);
    expect(entries).toMatchObject([
      { kind: 'permission_request', decision: 'denied' },
      { kind: 'notice', text: 'Interrupted: agent host restarted.' },
    ]);
  });
});
