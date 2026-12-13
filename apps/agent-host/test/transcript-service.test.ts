import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeUseCases,
  NO_CHAT_SEARCH,
  NO_QUOTA,
  NO_GIT,
  NO_GITHUB,
  NO_TEXT_SEARCH,
  NO_TRANSCRIPTS,
  NodeFileSystem,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import type { Repositories, TransactionRunner } from '@modelboard/core';
import {
  isProvisionalSeq,
  newAgentId,
  newItemId,
  newProjectId,
  PROVISIONAL_SEQ_MIN,
} from '@modelboard/shared';
import type { AgentEntry, AgentId, EntryId, Timestamp } from '@modelboard/shared';
import { sql } from 'kysely';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchUserMarks, pruneLegacyEntries } from '../src/sessions/legacy-entries.ts';
import { AgentSessionFiles, SessionFileIndexes } from '../src/sessions/session-files.ts';
import { TranscriptService } from '../src/sessions/transcript-service.ts';
import { ensureTranscript, findSessionFile, transcriptPath } from '../src/sessions/transcripts.ts';
import {
  assistantLine,
  jsonl,
  text,
  toolResultLine,
  toolUse,
  userLine,
  type Line,
} from './session-fixtures.ts';

const S1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const S2 = 'aaaaaaaa-0000-4000-8000-000000000002';
const S3 = 'aaaaaaaa-0000-4000-8000-000000000003';
const NOW = '2026-01-02T03:04:05.000Z' as Timestamp;

let home: string;
let db: ReturnType<typeof createDatabase>['db'];
let repos: Repositories;
let agentId: AgentId;
let cwd: string;
let live: AgentEntry[] | null;
let service: TranscriptService;
const dirA = () => join(home, 'acct-a');
const dirB = () => join(home, 'acct-b');

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'modelboard-transcripts-'));
  cwd = join(home, 'proj');
  mkdirSync(cwd);
  db = createDatabase({ dialect: 'sqlite', path: ':memory:' }).db;
  await runMigrations({ db, dialect: 'sqlite' });
  repos = createRepositories(db);
  const useCases = makeUseCases({
    repos,
    tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
    clock: systemClock,
    events: { publish: () => undefined },
    boardEvents: { publishBoard: () => undefined },
    fs: new NodeFileSystem(home),
    textSearch: NO_TEXT_SEARCH,
    accounts: { list: () => Promise.resolve([]), configDir: () => Promise.resolve(home) },
    chatSearch: NO_CHAT_SEARCH,
    quota: NO_QUOTA,
    github: NO_GITHUB,
    transcripts: NO_TRANSCRIPTS,
    git: NO_GIT,
  });
  const { project } = await useCases.projects.openProject({
    id: newProjectId(),
    path: cwd,
  });
  agentId = (
    await useCases.agents.createAgent(project.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
    })
  ).agent.id;
  live = null;
  service = new TranscriptService({
    repos,
    tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
    configDirs: () => Promise.resolve([dirA(), dirB()]),
    liveTail: () => Promise.resolve(live),
    logger: pino({ level: 'silent' }),
  });
});

afterEach(async () => {
  await db.destroy();
  rmSync(home, { recursive: true, force: true });
});

const writeSession = (configDir: string, sessionId: string, lines: readonly Line[]): void => {
  const path = transcriptPath(configDir, cwd, sessionId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, jsonl(lines));
};

/** Stores a row in the old content table, as a worker of an earlier release writes it. */
const legacyRow = async (
  row: Record<string, unknown> & { id: string; kind: string },
  createdAt: Timestamp = NOW,
) => {
  const { id, kind, ...fields } = row;
  await sql`insert or replace into agent_entries (id, agent_id, seq, kind, data, created_at)
    values (${id}, ${agentId},
      (select coalesce(max(seq), 0) + 1 from agent_entries where agent_id = ${agentId}),
      ${kind}, ${JSON.stringify(fields)}, ${createdAt})`.execute(db);
};

const userMark = (id: string, text: string | null, extra: { claudeUuid?: string } = {}) =>
  repos.marks.insert({
    id: id as EntryId,
    agentId,
    kind: 'user_message',
    sessionOrdinal: 1,
    afterEntryId: null,
    claudeUuid: extra.claudeUuid ?? null,
    blockIndex: extra.claudeUuid ? 0 : null,
    data: text === null ? { source: 'user' } : { text, source: 'user' },
    createdAt: NOW,
  });

/** Prune dependencies where every config dir keeps its session files for `days` days. */
const pruneDeps = (
  days = 90,
  extra: { tx?: TransactionRunner; logger?: { info: () => void; warn: () => void } } = {},
) => ({
  repos,
  tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
  transcripts: service,
  logger: pino({ level: 'silent' }),
  retention: (dirs: readonly { account: string | null; dir: string }[]) =>
    Promise.resolve(dirs.map(({ account }) => ({ account, days, persisted: true }))),
  ...extra,
});

/** A subagent's file beside the session file, holding a tool call. */
const writeSubagent = (configDir: string, sessionId: string, toolUseId: string): void => {
  const path = join(
    dirname(transcriptPath(configDir, cwd, sessionId)),
    sessionId,
    'subagents',
    'agent-a1.jsonl',
  );
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, jsonl([assistantLine('msg_sub', toolUse(toolUseId))]));
};

const subRow = (id: string) => ({
  agentId,
  createdAt: NOW,
  id,
  kind: 'tool_call',
  toolUseId: id,
  name: 'Bash',
  input: {},
  parentToolUseId: 'task-1',
  result: null,
});

const summary = (entries: readonly AgentEntry[]) =>
  entries.map((e) => {
    switch (e.kind) {
      case 'user_message':
      case 'assistant_text':
      case 'notice':
        return `${e.kind}:${e.text}`;
      default:
        return `${e.kind}:${e.id}`;
    }
  });

describe('TranscriptService', () => {
  it('reads two sessions with marks and the live tail, and pages with after', async () => {
    const u1 = '00000000-0000-4000-9000-000000000001';
    const u2 = '00000000-0000-4000-9000-000000000002';
    // The first session sits in its recorded account's dir; the second is found by search.
    writeSession(dirA(), S1, [
      userLine('hello', {}, u1),
      assistantLine('msg_1', text('Hi')),
      assistantLine('msg_1', toolUse('tu1')),
      toolResultLine('tu1', 'ok'),
    ]);
    writeSession(dirB(), S2, [userLine('again', {}, u2), assistantLine('msg_2', text('Back'))]);
    await repos.sessions.upsert(agentId, S1, NOW, dirA());
    await repos.sessions.upsert(agentId, S2, NOW, null);
    await userMark('m-hello', null, { claudeUuid: u1 });
    await repos.marks.insert({
      id: 'm-notice' as EntryId,
      agentId,
      kind: 'notice',
      sessionOrdinal: 1,
      afterEntryId: 'msg_1:0' as EntryId,
      claudeUuid: null,
      blockIndex: null,
      data: { text: 'Model changed' },
      createdAt: NOW,
    });
    live = [
      {
        id: 'msg_3:0' as EntryId,
        agentId,
        kind: 'assistant_text',
        text: 'Still typing',
        seq: PROVISIONAL_SEQ_MIN + 1,
        createdAt: NOW,
      },
    ];

    const all = await service.listEntries(agentId, 0);
    expect(summary(all)).toEqual([
      'user_message:hello',
      'assistant_text:Hi',
      'notice:Model changed',
      'tool_call:tu1',
      'user_message:again',
      'assistant_text:Back',
      'assistant_text:Still typing',
    ]);
    expect(all[0]?.id).toBe('m-hello');
    expect(all.at(-1)?.seq).toSatisfy(isProvisionalSeq);
    for (let i = 0; i < all.length; i++) {
      const page = await service.listEntries(agentId, all[i]?.seq ?? 0);
      expect(page).toEqual(all.slice(i + 1));
    }
    // What a pickup reads: the first message and the latest entries of some kinds.
    expect(summary(await service.listFirst(agentId, 1, ['user_message']))).toEqual([
      'user_message:hello',
    ]);
    expect(summary(await service.listRecent(agentId, 2, ['user_message', 'notice']))).toEqual([
      'notice:Model changed',
      'user_message:again',
    ]);
    expect(await service.listRecent(agentId, 2)).toEqual(all.slice(-2));
  });

  it('refines an Agent call from its subagent files and serves the run on demand', async () => {
    const session = [
      userLine('go'),
      assistantLine(
        'msg_1',
        toolUse('toolu_ag', 'Agent', { subagent_type: 'Explore', description: 'Find it' }),
      ),
      toolResultLine('toolu_ag', 'The report'),
    ];
    writeSession(dirA(), S1, session);
    await repos.sessions.upsert(agentId, S1, NOW, dirA());
    const dir = join(dirname(transcriptPath(dirA(), cwd, S1)), S1, 'subagents');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'agent-a1.meta.json'),
      JSON.stringify({
        toolUseId: 'toolu_ag',
        agentType: 'Explore',
        description: 'Find it',
        finished: true,
      }),
    );
    writeFileSync(
      join(dir, 'agent-a1.jsonl'),
      jsonl([
        assistantLine('msg_s1', toolUse('toolu_in', 'Read', {})),
        toolResultLine('toolu_in', 'file'),
        assistantLine('msg_s2', text('Sub report')),
      ]),
    );

    const call = (await service.listEntries(agentId, 0)).find((e) => e.kind === 'tool_call');
    expect(call).toMatchObject({
      toolUseId: 'toolu_ag',
      subagent: { agentType: 'Explore', status: 'done', toolCount: 1 },
    });
    const run = await service.stepEntries(agentId, 'toolu_ag');
    expect(summary(run)).toEqual(['tool_call:toolu_in', 'assistant_text:Sub report']);
    expect(run.map((e) => e.seq)).toEqual([1, 2]);
    expect(await service.stepEntries(agentId, 'toolu_unknown')).toEqual([]);
  });

  it('shows a notice for a session file nobody has, unless its worker is still writing it', async () => {
    writeSession(dirA(), S1, [userLine('hello'), assistantLine('msg_1', text('Hi'))]);
    await repos.sessions.upsert(agentId, S1, NOW, dirA());
    await repos.sessions.upsert(agentId, S2, NOW, dirA());
    await repos.sessions.upsert(agentId, S3, NOW, null);

    expect(summary(await service.listEntries(agentId, 0))).toEqual([
      'user_message:hello',
      'assistant_text:Hi',
      'notice:Claude Code removed this part of the conversation.',
      'notice:Claude Code removed this part of the conversation.',
    ]);
    live = [];
    const running = await service.listEntries(agentId, 0);
    expect(running.map((e) => e.id)).toContain(`transcript-missing:${S2}`);
    expect(running.map((e) => e.id)).not.toContain(`transcript-missing:${S3}`);
  });
  it("places an earlier release's message and turn result, once each", async () => {
    await repos.sessions.upsert(agentId, S1, NOW, dirA());
    writeSession(dirA(), S1, [
      userLine('hello', { timestamp: NOW }, 'line-1'),
      assistantLine('msg_1', text('hi')),
      userLine('again', { timestamp: NOW }, 'line-2'),
    ]);
    await legacyRow({
      id: 'row-1',
      kind: 'user_message',
      text: 'hello',
      source: 'user',
      attachments: [],
      pickup: null,
      handoff: false,
      manualHandoff: false,
    });
    await legacyRow({ id: 'msg_1:0', kind: 'assistant_text', text: 'hi' });
    await legacyRow({ id: 'turn-1', kind: 'notice', text: 'Done' });

    const entries = await service.listEntries(agentId, 0);
    expect(entries.map((e) => e.id)).toEqual(['row-1', 'msg_1:0', 'turn-1', 'line-2']);
  });

  it('shows rows an earlier release wrote after the migration last, and its mark rewrites', async () => {
    const u1 = '00000000-0000-4000-9000-000000000001';
    const before = '2026-01-02T03:00:00.000Z' as Timestamp;
    const after = '2026-01-02T03:10:00.000Z' as Timestamp;
    writeSession(dirA(), S1, [userLine('hello', {}, u1), assistantLine('msg_1', text('Hi'))]);
    await repos.sessions.upsert(agentId, S1, NOW, dirA());
    await userMark('m-hello', null, { claudeUuid: u1 });
    const permission = {
      kind: 'permission_request',
      requestId: 'r1',
      toolName: 'Bash',
      input: {},
      title: null,
      reason: null,
    };
    await repos.marks.insert({
      id: 'perm' as EntryId,
      agentId,
      kind: 'permission_request',
      sessionOrdinal: 1,
      afterEntryId: 'msg_1:0' as EntryId,
      claudeUuid: null,
      blockIndex: null,
      data: { ...permission, decision: 'pending' },
      createdAt: NOW,
    });
    await legacyRow({ id: 'old:0', kind: 'assistant_text', text: 'Archived' }, before);
    // The old worker decides the request the prune moved, then goes on with its seqs from 1.
    await legacyRow({ ...permission, id: 'perm', decision: 'allowed' }, after);
    await legacyRow({ id: 'msg_2:0', kind: 'assistant_text', text: 'Late' }, after);
    await legacyRow({ id: 'late-turn', kind: 'notice', text: 'Stopped' }, after);

    const all = await service.listEntries(agentId, 0);
    expect(summary(all)).toEqual([
      'assistant_text:Archived',
      'user_message:hello',
      'assistant_text:Hi',
      'permission_request:perm',
      'assistant_text:Late',
      'notice:Stopped',
    ]);
    expect(all.find((e) => e.id === 'perm')).toMatchObject({ decision: 'allowed' });
    // A reader that has every final entry still gets the late rows.
    const cursor = all.filter((e) => !isProvisionalSeq(e.seq)).at(-1)?.seq ?? 0;
    expect(summary(await service.listEntries(agentId, cursor))).toEqual([
      'assistant_text:Late',
      'notice:Stopped',
    ]);
    // Once the file has a late row, it shows from there.
    writeSession(dirA(), S1, [
      userLine('hello', {}, u1),
      assistantLine('msg_1', text('Hi')),
      assistantLine('msg_2', text('Late')),
    ]);
    const confirmed = await service.listEntries(agentId, 0);
    expect(summary(confirmed).at(-2)).toBe('assistant_text:Late');
    expect(confirmed.find((e) => e.id === 'msg_2:0')?.seq).toBeLessThan(PROVISIONAL_SEQ_MIN);
  });
});

describe('AgentSessionFiles', () => {
  it("reuses the cached index of the agent's session file", async () => {
    writeSession(dirA(), S1, [userLine('hello'), assistantLine('msg_1', text('Hi'))]);
    const agent = await repos.agents.findById(agentId);
    if (!agent) throw new Error('no agent');
    await repos.agents.updateRuntime(agentId, { ...agent, claudeSessionId: S1 }, NOW);
    const logger = pino({ level: 'silent' });
    const files = new AgentSessionFiles(
      repos,
      systemClock,
      () => Promise.resolve([dirA()]),
      logger,
      new SessionFileIndexes(logger),
    );
    const first = await files.current(agentId);
    expect(first.index?.lastEntryId).toBe('msg_1:0');
    writeSession(dirA(), S1, [
      userLine('hello'),
      assistantLine('msg_1', text('Hi')),
      assistantLine('msg_2', text('More')),
    ]);
    const second = await files.current(agentId);
    expect(second.index).toBe(first.index);
    expect(second.index?.lastEntryId).toBe('msg_2:0');
  });
});

describe('pruneLegacyEntries', () => {
  it('moves metadata rows written after the migration into marks, once and in order', async () => {
    writeSession(dirB(), S1, [userLine('hi', {}), assistantLine('msg_1', text('One'))]);
    await repos.sessions.upsert(agentId, S1, NOW, null);
    const content = { agentId, createdAt: NOW };
    await legacyRow({ ...content, id: 'msg_1:0', kind: 'assistant_text', text: 'One' });
    await legacyRow({
      ...content,
      id: 'sub-tool',
      kind: 'tool_call',
      toolUseId: 'sub-tool',
      name: 'Bash',
      input: {},
      parentToolUseId: 'task-1',
      result: null,
    });
    await legacyRow({ id: 'late-notice', kind: 'notice', text: 'Stopped' });
    await legacyRow({ id: 'late-user', kind: 'user_message', text: 'hi', source: 'user' });
    await legacyRow({ id: 'old:0', kind: 'assistant_text', text: 'Old' });
    writeSubagent(dirB(), S1, 'sub-tool');
    await legacyRow({ id: 'late-result', kind: 'notice', text: 'After old' });

    const deps = pruneDeps();
    const first = await pruneLegacyEntries(deps);
    expect(first).toMatchObject({ agents: 1, moved: 3, deleted: 2, kept: 1 });
    expect((await repos.legacyEntries.listByAgent(agentId)).map((e) => e.id)).toEqual(['old:0']);
    const marks = await repos.marks.listByAgent(agentId);
    // Anchored after the nearest earlier content row that is not a subagent's.
    expect(marks.map((m) => [m.id, m.kind, m.afterEntryId])).toEqual([
      ['late-notice', 'notice', 'msg_1:0'],
      ['late-user', 'user_message', 'msg_1:0'],
      ['late-result', 'notice', 'old:0'],
    ]);
    expect(marks.map((m) => m.seq)).toEqual([1, 2, 3]);
    expect(marks[1]?.data).toMatchObject({ source: 'user' });

    const again = await pruneLegacyEntries(deps);
    expect(again).toMatchObject({ moved: 0, deleted: 0, matched: 0 });
    expect(await repos.marks.listByAgent(agentId)).toEqual(marks);
  });

  it('ties user messages to their lines, drops rows the file holds and keeps the rest', async () => {
    const first = '00000000-0000-4000-9000-000000000011';
    const batch = '00000000-0000-4000-9000-000000000012';
    writeSession(dirB(), S1, [
      userLine('first', {}, first),
      assistantLine('msg_1', text('One')),
      userLine('a\n\nb', {}, batch),
      assistantLine('msg_2', text('Two')),
    ]);
    await repos.sessions.upsert(agentId, S1, NOW, null);
    await userMark('m-earlier', 'from a session before /clear');
    await userMark('m-first', 'first');
    await userMark('m-a', 'a');
    await userMark('m-b', 'b');
    const content = { agentId, createdAt: NOW };
    writeSubagent(dirB(), S1, 'sub-tool');
    await legacyRow(subRow('sub-tool'));
    await legacyRow({
      ...content,
      id: 'msg_1:0',
      kind: 'assistant_text',
      text: 'One',
    });
    await legacyRow({
      ...content,
      id: 'old:0',
      kind: 'assistant_text',
      text: 'Old',
    });

    const deps = pruneDeps();
    expect(await pruneLegacyEntries(deps)).toEqual({
      agents: 1,
      deleted: 2,
      kept: 1,
      matched: 3,
      moved: 0,
    });
    expect((await repos.legacyEntries.listByAgent(agentId)).map((e) => e.id)).toEqual(['old:0']);
    const marks = new Map((await repos.marks.listByAgent(agentId)).map((m) => [m.id, m]));
    expect(marks.get('m-earlier' as EntryId)).toMatchObject({ claudeUuid: null });
    expect(marks.get('m-first' as EntryId)).toMatchObject({ claudeUuid: first, blockIndex: 0 });
    expect(marks.get('m-first' as EntryId)?.data).toMatchObject({ text: 'first' });
    expect(marks.get('m-a' as EntryId)).toMatchObject({ claudeUuid: batch, blockIndex: 0 });
    expect(marks.get('m-b' as EntryId)).toMatchObject({
      claudeUuid: batch,
      blockIndex: 1,
      data: { text: 'b' },
    });

    expect(await pruneLegacyEntries(deps)).toEqual({
      agents: 1,
      deleted: 0,
      kept: 1,
      matched: 0,
      moved: 0,
    });
    // The archive row and the message before it come first; the batch shows as two messages.
    expect(summary(await service.listEntries(agentId, 0))).toEqual([
      'user_message:from a session before /clear',
      'assistant_text:Old',
      'user_message:first',
      'assistant_text:One',
      'user_message:a',
      'user_message:b',
      'assistant_text:Two',
    ]);
  });

  it('matches in order and passes over lines no mark has', () => {
    const mark = (id: string, text: string, seq: number) => ({
      id: id as EntryId,
      agentId,
      seq,
      kind: 'user_message' as const,
      sessionOrdinal: 1,
      afterEntryId: null,
      claudeUuid: null,
      blockIndex: null,
      data: { text, source: 'user' } as Record<string, unknown>,
      createdAt: NOW,
    });
    const line = (uuid: string, blocks: string[], isString = true) => ({
      uuid,
      lineOffset: 0,
      blocks,
      isString,
      createdAt: NOW,
    });
    const matches = matchUserMarks(
      [mark('x', 'same', 1), mark('y', 'same', 2)],
      [line('l1', ['typed elsewhere']), line('l2', ['same']), line('l3', ['same '])],
    );
    expect(matches).toEqual([
      { id: 'x', claudeUuid: 'l2', blockIndex: 0 },
      { id: 'y', claudeUuid: 'l3', blockIndex: 0 },
    ]);

    // A message sent with a pickup's context matches the prompt it was sent as, and keeps its text.
    const pickedUp = mark('z', 'go on', 3);
    pickedUp.data = {
      ...pickedUp.data,
      pickup: { agentId, itemId: null, title: 'Old', context: 'DIGEST', firstRequest: null },
    };
    expect(matchUserMarks([pickedUp], [line('l4', ['DIGEST\n\ngo on'])])).toEqual([
      { id: 'z', claudeUuid: 'l4', blockIndex: 0 },
    ]);
  });

  it('binds a line only to a mark written before it and within ten minutes', () => {
    const at = (iso: string) => iso as Timestamp;
    const mark = (id: string, createdAt: Timestamp) => ({
      id: id as EntryId,
      agentId,
      seq: 1,
      kind: 'user_message' as const,
      sessionOrdinal: 1,
      afterEntryId: null,
      claudeUuid: null,
      blockIndex: null,
      data: { text: 'same', source: 'user' } as Record<string, unknown>,
      createdAt,
    });
    const line = (uuid: string, createdAt: Timestamp) => ({
      uuid,
      lineOffset: 0,
      blocks: ['same'],
      isString: true,
      createdAt,
    });
    const lineAt = at('2026-01-02T03:04:05.000Z');
    expect(
      matchUserMarks([mark('old', at('2026-01-01T03:04:05.000Z'))], [line('l', lineAt)]),
    ).toEqual([]);
    expect(
      matchUserMarks([mark('later', at('2026-01-02T03:04:06.000Z'))], [line('l', lineAt)]),
    ).toEqual([]);
    expect(
      matchUserMarks([mark('near', at('2026-01-02T03:00:05.000Z'))], [line('l', lineAt)]),
    ).toEqual([{ id: 'near', claudeUuid: 'l', blockIndex: 0 }]);
  });
});

describe('pruneLegacyEntries guards', () => {
  it('keeps subagent rows no subagent file holds', async () => {
    writeSession(dirB(), S1, [userLine('hi', {}), assistantLine('msg_1', text('One'))]);
    await repos.sessions.upsert(agentId, S1, NOW, null);
    writeSubagent(dirB(), S1, 'in-file');
    await legacyRow(subRow('in-file'));
    await legacyRow(subRow('nowhere'));
    expect(await pruneLegacyEntries(pruneDeps())).toMatchObject({ deleted: 1, kept: 1 });
    expect((await repos.legacyEntries.listByAgent(agentId)).map((e) => e.id)).toEqual(['nowhere']);
  });

  it('deletes no content rows where Claude Code keeps files under 90 days, but moves metadata', async () => {
    writeSession(dirB(), S1, [userLine('hi', {}), assistantLine('msg_1', text('One'))]);
    await repos.sessions.upsert(agentId, S1, NOW, null);
    await legacyRow({
      agentId,
      createdAt: NOW,
      id: 'msg_1:0',
      kind: 'assistant_text',
      text: 'One',
    });
    await legacyRow({ id: 'late-notice', kind: 'notice', text: 'Stopped' });
    const warn = vi.fn();
    const deps = pruneDeps(30, { logger: { info: vi.fn(), warn } });
    expect(await pruneLegacyEntries(deps)).toMatchObject({ deleted: 0, kept: 1, moved: 1 });
    expect((await repos.legacyEntries.listByAgent(agentId)).map((e) => e.id)).toEqual(['msg_1:0']);
    expect(await repos.marks.findById('late-notice' as EntryId)).toBeDefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('does not scan prompt lines when every user mark has its line', async () => {
    writeSession(dirB(), S1, [userLine('hi', {}), assistantLine('msg_1', text('One'))]);
    await repos.sessions.upsert(agentId, S1, NOW, null);
    await legacyRow({
      agentId,
      createdAt: NOW,
      id: 'msg_1:0',
      kind: 'assistant_text',
      text: 'One',
    });
    await userMark('done', 'hi', { claudeUuid: 'some-line' });
    const file = (await service.sessionFiles(agentId))[0]?.file;
    if (!file) throw new Error('no session file');
    const scan = vi.spyOn(file, 'userLines');
    await pruneLegacyEntries(pruneDeps());
    expect(scan).not.toHaveBeenCalled();
  });

  it('moves a metadata row and deletes its legacy row together', async () => {
    await repos.sessions.upsert(agentId, S1, NOW, null);
    await legacyRow({ id: 'late-notice', kind: 'notice', text: 'Stopped' });
    const real = new KyselyTransactionRunner({ db, dialect: 'sqlite' });
    const failing: TransactionRunner = {
      run: (work) =>
        real.run((r) =>
          work({
            ...r,
            legacyEntries: Object.assign(
              Object.create(r.legacyEntries) as Repositories['legacyEntries'],
              {
                deleteByIds: () => Promise.reject(new Error('disk')),
              },
            ),
          }),
        ),
    };
    await pruneLegacyEntries(pruneDeps(90, { tx: failing }));
    expect(await repos.marks.findById('late-notice' as EntryId)).toBeUndefined();
    expect(await repos.legacyEntries.listByAgent(agentId)).toHaveLength(1);
  });
});

describe('session file copies', () => {
  const touch = (path: string, seconds: number) => {
    utimesSync(path, seconds, seconds);
  };

  it('prefers the most recently modified copy over the largest', async () => {
    writeSession(dirA(), S1, [userLine('hi'), assistantLine('msg_1', text('a long answer here'))]);
    writeSession(dirB(), S1, [userLine('hi')]);
    touch(transcriptPath(dirA(), cwd, S1), 1000);
    touch(transcriptPath(dirB(), cwd, S1), 2000);
    expect(await findSessionFile(S1, cwd, null, [dirA(), dirB()])).toBe(
      transcriptPath(dirB(), cwd, S1),
    );
  });

  it('keeps a newer copy in the target when the recorded dir is unknown', async () => {
    writeSession(dirA(), S1, [userLine('old')]);
    writeSession(dirB(), S1, [userLine('new')]);
    touch(transcriptPath(dirA(), cwd, S1), 1000);
    touch(transcriptPath(dirB(), cwd, S1), 2000);
    // With no recorded dir the target's newer copy stays; a recorded dir's copy wins.
    expect(await ensureTranscript(S1, cwd, dirB(), [dirA()], null)).toBe(true);
    expect(readFileSync(transcriptPath(dirB(), cwd, S1), 'utf8')).toContain('new');
    expect(await ensureTranscript(S1, cwd, dirB(), [dirA()], dirA())).toBe(true);
    expect(readFileSync(transcriptPath(dirB(), cwd, S1), 'utf8')).toContain('old');
  });
});
