import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
  isProvisionalSeq,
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
import type { PermissionAnswer, PermissionAsk } from '../src/runtime/agent-runtime.ts';
import { SessionFileIndex } from '../src/runtime/session-file.ts';
import { AgentRecords } from '../src/sessions/agent-records.ts';
import { PermissionBroker } from '../src/sessions/permission-broker.ts';
import { recoverAgents } from '../src/sessions/recovery.ts';
import { AgentSessionFiles } from '../src/sessions/session-files.ts';
import { SessionManager } from '../src/sessions/session-manager.ts';
import { mergeTranscript, toTranscriptMark } from '../src/sessions/transcript-merge.ts';
import { accountConfigDirs, transcriptPath } from '../src/sessions/transcripts.ts';
import { TurnSlots } from '../src/sessions/turn-slots.ts';
import { FakeRuntime } from './fakes.ts';
import type { FakeSession } from './fakes.ts';
import {
  assistantLine,
  jsonl,
  text,
  toolResultLine,
  toolUse,
  userLine,
} from './session-fixtures.ts';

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
  });
  const runtime = new FakeRuntime();
  const logger = pino({ level: 'silent' });
  const defaultConfigDir = join(home, '.claude');
  const files = new AgentSessionFiles(
    repos,
    systemClock,
    () => accountConfigDirs(accounts, defaultConfigDir, logger),
    logger,
  );
  const records = new AgentRecords(repos, bus, systemClock, files);
  const manager = new SessionManager({
    runtime,
    records,
    broker: new PermissionBroker(records, logger),
    repos,
    files,
    accounts,
    slots: new TurnSlots(maxRunning),
    clock: systemClock,
    logger,
    idleTimeoutMs: 60_000,
    defaultConfigDir,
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
  /** The transcript as a reader assembles it: session files, marks and the live tail. */
  const entriesOf = async (id: AgentId) => {
    const sessions = await repos.sessions.listByAgent(id);
    const bands = await Promise.all(
      sessions.map(async (s) => {
        const index = new SessionFileIndex(
          transcriptPath(s.configDir ?? defaultConfigDir, join(home, 'proj'), s.claudeSessionId),
        );
        await index.update();
        return { ordinal: s.ordinal, file: index.exists ? index : null };
      }),
    );
    const marks = await repos.marks.listByAgent(id);
    return mergeTranscript({
      agentId: id,
      bands,
      marks: marks.map(toTranscriptMark),
      live: records.liveEntries(id),
    });
  };
  /** Chat rows stored the old way; nothing writes them any more. */
  const storedContent = (id: AgentId) => repos.legacyEntries.listByAgent(id);
  const sessionFile = (sessionId: string, dir = defaultConfigDir) =>
    transcriptPath(dir, join(home, 'proj'), sessionId);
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
    storedContent,
    sessionFile,
    send,
    statusIs,
  };
};

const call = (id: string) => ({
  id: id as EntryId,
  kind: 'tool_call' as const,
  toolUseId: id,
  name: 'Bash',
  input: { command: 'ls' },
  parentToolUseId: null,
  result: null,
});

const ask = (
  toolName: string,
  toolUseId: string | null = null,
  subagentId: string | null = null,
): PermissionAsk => ({
  toolName,
  input: { command: 'ls' },
  title: `Claude wants to run ${toolName}`,
  reason: null,
  toolUseId,
  subagentId,
  signal: new AbortController().signal,
});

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
    expect(session.prompts).toEqual([{ uuid: messageId, texts: ['hi'] }]);
    // Chat content stays in Claude's session file; only metadata is stored.
    expect(await t.storedContent(agent.id)).toEqual([]);
    expect((await t.repos.marks.listByAgent(agent.id)).map((m) => m.kind)).toEqual([
      'user_message',
      'turn_result',
    ]);
    expect(await t.repos.sessions.listByAgent(agent.id)).toMatchObject([
      { ordinal: 1, claudeSessionId: 'sess-1', configDir: join(home, '.claude') },
    ]);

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

  it('sends messages that arrive mid-turn as the next turn and queues past the limit', async () => {
    const t = await setup(1);
    const a = await t.newAgent();
    const b = await t.newAgent();
    await t.send(a.id, 'one');
    const sessionA = await t.turnSent(0);
    const two = newMessageId();
    const three = newMessageId();
    await t.send(a.id, 'two', two);
    await t.send(a.id, 'three', three);
    await t.send(b.id, 'b1');
    await t.statusIs(b.id, 'queued');

    sessionA.endTurn();
    const sessionB = await t.turnSent(1);
    await t.statusIs(a.id, 'queued');
    sessionB.endTurn();
    await t.turnSent(0, 2);
    await t.statusIs(a.id, 'running');
    // Queued messages go as one prompt, one text block each, under the first one's id.
    expect(sessionA.prompts[1]).toEqual({ uuid: two, texts: ['two', 'three'] });
    expect(await t.repos.marks.findById(three as string as EntryId)).toMatchObject({
      claudeUuid: two,
      blockIndex: 1,
      data: { text: 'three' },
    });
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
    const answer: Promise<PermissionAnswer> = session.spec.canUseTool(ask('Bash'));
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
      expect(await t.repos.marks.findById(request.id)).toMatchObject({
        data: { decision: 'allowed' },
      });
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

  it('shows everything streamed mid-turn, then moves it to its file positions', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    const messageId = newMessageId();
    await t.send(agent.id, 'hi', messageId);
    const session = await t.turnSent(0);
    session.emit(
      { type: 'session', sessionId: 'sess-1' },
      { type: 'entry', entry: { id: 'msg_1:0' as EntryId, kind: 'assistant_text', text: 'Look' } },
      { type: 'entry', entry: call('tu_1') },
      { type: 'entry', entry: { ...call('tu_1'), result: { text: 'a.txt', isError: false } } },
      { type: 'entry', entry: { id: 'msg_2:0' as EntryId, kind: 'assistant_text', text: 'Done' } },
    );
    // Claude Code has written the prompt and the call so far, not the result or the reply.
    const file = t.sessionFile('sess-1');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      jsonl([
        userLine('hi', {}, messageId),
        assistantLine('msg_1', text('Look')),
        assistantLine('msg_1', toolUse('tu_1')),
      ]),
    );
    await vi.waitFor(() => {
      expect(t.records.liveEntries(agent.id)).toHaveLength(4);
    });

    // A reload now reads the file and the worker's live tail.
    const midTurn = await t.entriesOf(agent.id);
    expect(midTurn.map((e) => e.id)).toEqual([messageId, 'msg_1:0', 'tu_1', 'msg_2:0']);
    expect(midTurn[2]).toMatchObject({ result: { text: 'a.txt' } });

    appendFileSync(
      file,
      jsonl([toolResultLine('tu_1', 'a.txt'), assistantLine('msg_2', text('Done'))]),
    );
    session.endTurn();
    await t.statusIs(agent.id, 'idle');
    await vi.waitFor(() => {
      expect(t.records.liveEntries(agent.id)).toEqual([]);
    });
    const final = await t.entriesOf(agent.id);
    expect(final.map((e) => e.kind)).toEqual([
      'user_message',
      'assistant_text',
      'tool_call',
      'assistant_text',
      'turn_result',
    ]);
    expect(final[0]).toMatchObject({ text: 'hi' });
    expect(final.some((e) => isProvisionalSeq(e.seq))).toBe(false);
    // The browser was told each final position.
    const rekeyed = new Map(
      t.events.flatMap((e) =>
        e.event.type === 'agent.rekeyed' ? e.event.seqs.map((k) => [k.id, k.seq] as const) : [],
      ),
    );
    for (const e of final) expect(rekeyed.get(e.id)).toBe(e.seq);
    // The file holds the prompt now, so its stored copy is gone; no content was ever stored.
    const mark = await t.repos.marks.findById(messageId as string as EntryId);
    expect(mark?.data).not.toHaveProperty('text');
    expect(await t.storedContent(agent.id)).toEqual([]);
  });

  it('shows a permission request after its tool call, or after the last entry for a subagent', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    const messageId = newMessageId();
    await t.send(agent.id, 'run ls', messageId);
    const session = await t.turnSent(0);
    session.emit(
      { type: 'session', sessionId: 'sess-1' },
      { type: 'entry', entry: call('tu_1') },
      { type: 'entry', entry: { id: 'msg_1:1' as EntryId, kind: 'assistant_text', text: 'Also' } },
    );
    void session.spec.canUseTool(ask('Bash', 'tu_1'));
    void session.spec.canUseTool(ask('Read', 'tu_sub', 'subagent-1'));
    const requests = async () =>
      (await t.repos.marks.listByAgent(agent.id)).filter((m) => m.kind === 'permission_request');
    await vi.waitFor(async () => {
      expect(await requests()).toHaveLength(2);
    });
    const [main, sub] = await requests();
    expect(main).toMatchObject({ afterEntryId: 'tu_1', sessionOrdinal: 1 });
    expect(sub).toMatchObject({ afterEntryId: 'msg_1:1', sessionOrdinal: 1 });

    const file = t.sessionFile('sess-1');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      jsonl([
        userLine('run ls', {}, messageId),
        assistantLine('msg_1', toolUse('tu_1')),
        assistantLine('msg_1', text('Also')),
      ]),
    );
    const ids = (await t.entriesOf(agent.id)).map((e) => e.id as string);
    expect(ids).toEqual([messageId, 'tu_1', main?.id, 'msg_1:1', sub?.id]);
  });

  it('resumes from the newest copy after switching accounts and back', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    await t.send(agent.id, 'first');
    const first = await t.turnSent(0);
    first.emit({ type: 'session', sessionId: 'sess-1' });
    first.endTurn();
    await t.statusIs(agent.id, 'idle');
    const inDefault = t.sessionFile('sess-1');
    mkdirSync(dirname(inDefault), { recursive: true });
    writeFileSync(inDefault, jsonl([userLine('first')]));

    const now = new Date().toISOString() as Timestamp;
    await t.repos.agents.updateConfig(agent.id, { ...agent, account: 'b' }, now);
    await t.manager.reloadConfig(agent.id);
    await t.send(agent.id, 'second');
    const second = await t.turnSent(1);
    expect(second.spec).toMatchObject({ resume: 'sess-1', configDir: join(home, 'acct-b') });
    const inB = t.sessionFile('sess-1', join(home, 'acct-b'));
    appendFileSync(inB, jsonl([userLine('second')]));
    second.endTurn();
    await t.statusIs(agent.id, 'idle');
    expect(await t.repos.sessions.listByAgent(agent.id)).toMatchObject([
      { claudeSessionId: 'sess-1', configDir: join(home, 'acct-b') },
    ]);

    // Back to the default account, whose copy lacks the turn run under b.
    await t.repos.agents.updateConfig(agent.id, { ...agent, account: null }, now);
    await t.manager.reloadConfig(agent.id);
    await t.send(agent.id, 'third');
    expect((await t.turnSent(2)).spec).toMatchObject({ resume: 'sess-1', configDir: null });
    expect(readFileSync(inDefault, 'utf8')).toBe(readFileSync(inB, 'utf8'));
  });

  it('resets agents a stopped host left mid-turn', async () => {
    const t = await setup();
    const agent = await t.newAgent();
    const now = new Date().toISOString() as Timestamp;
    await t.repos.agents.updateRuntime(agent.id, { ...agent, status: 'awaiting_permission' }, now);
    await t.repos.marks.insert({
      id: 'p1' as EntryId,
      agentId: agent.id,
      kind: 'permission_request',
      sessionOrdinal: null,
      afterEntryId: null,
      claudeUuid: null,
      blockIndex: null,
      data: {
        requestId: 'p1',
        toolName: 'Bash',
        input: {},
        title: null,
        reason: null,
        decision: 'pending',
      },
      createdAt: now,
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
