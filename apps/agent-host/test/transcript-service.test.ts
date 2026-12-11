import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeUseCases,
  NO_CHAT_SEARCH,
  NO_GITHUB,
  NO_TRANSCRIPTS,
  NodeFileSystem,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import type { Repositories } from '@modelboard/core';
import {
  isProvisionalSeq,
  newAgentId,
  newItemId,
  newWorkspaceId,
  PROVISIONAL_SEQ_MIN,
} from '@modelboard/shared';
import type { AgentEntry, AgentId, EntryId, Timestamp } from '@modelboard/shared';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { matchUserMarks, pruneLegacyEntries } from '../src/sessions/legacy-entries.ts';
import { TranscriptService } from '../src/sessions/transcript-service.ts';
import { transcriptPath } from '../src/sessions/transcripts.ts';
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
let db: ReturnType<typeof createDatabase>;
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
  db = createDatabase(':memory:');
  await runMigrations(db);
  repos = createRepositories(db);
  const useCases = makeUseCases({
    repos,
    tx: new KyselyTransactionRunner(db),
    clock: systemClock,
    events: { publish: () => undefined },
    fs: new NodeFileSystem(home),
    accounts: { list: () => Promise.resolve([]), configDir: () => Promise.resolve(home) },
    chatSearch: NO_CHAT_SEARCH,
    github: NO_GITHUB,
    transcripts: NO_TRANSCRIPTS,
  });
  const { workspace } = await useCases.workspaces.openWorkspace({
    id: newWorkspaceId(),
    path: cwd,
  });
  agentId = (
    await useCases.agents.createAgent(workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
    })
  ).agent.id;
  live = null;
  service = new TranscriptService({
    repos,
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
});

describe('pruneLegacyEntries', () => {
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
    await repos.entries.upsert({
      ...content,
      id: 'sub-tool' as EntryId,
      kind: 'tool_call',
      toolUseId: 'sub-tool',
      name: 'Bash',
      input: {},
      parentToolUseId: 'task-1',
      result: null,
    });
    await repos.entries.upsert({
      ...content,
      id: 'msg_1:0' as EntryId,
      kind: 'assistant_text',
      text: 'One',
    });
    await repos.entries.upsert({
      ...content,
      id: 'old:0' as EntryId,
      kind: 'assistant_text',
      text: 'Old',
    });

    const deps = { repos, transcripts: service, logger: pino({ level: 'silent' }) };
    expect(await pruneLegacyEntries(deps)).toEqual({ agents: 1, deleted: 2, kept: 1, matched: 3 });
    expect((await repos.legacyEntries.listByAgent(agentId)).map((e) => e.id)).toEqual(['old:0']);
    const marks = new Map((await repos.marks.listByAgent(agentId)).map((m) => [m.id, m]));
    expect(marks.get('m-earlier' as EntryId)).toMatchObject({ claudeUuid: null });
    expect(marks.get('m-first' as EntryId)).toMatchObject({ claudeUuid: first, blockIndex: 0 });
    expect(marks.get('m-first' as EntryId)?.data).not.toHaveProperty('text');
    expect(marks.get('m-a' as EntryId)).toMatchObject({ claudeUuid: batch, blockIndex: 0 });
    expect(marks.get('m-b' as EntryId)).toMatchObject({
      claudeUuid: batch,
      blockIndex: 1,
      data: { text: 'b' },
    });

    expect(await pruneLegacyEntries(deps)).toEqual({ agents: 1, deleted: 0, kept: 1, matched: 0 });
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
      { id: 'x', claudeUuid: 'l2', blockIndex: 0, clearText: true },
      { id: 'y', claudeUuid: 'l3', blockIndex: 0, clearText: false },
    ]);

    // A message sent with a pickup's context matches the prompt it was sent as, and keeps its text.
    const pickedUp = mark('z', 'go on', 3);
    pickedUp.data = {
      ...pickedUp.data,
      pickup: { agentId, itemId: null, title: 'Old', context: 'DIGEST', firstRequest: null },
    };
    expect(matchUserMarks([pickedUp], [line('l4', ['DIGEST\n\ngo on'])])).toEqual([
      { id: 'z', claudeUuid: 'l4', blockIndex: 0, clearText: false },
    ]);
  });
});
