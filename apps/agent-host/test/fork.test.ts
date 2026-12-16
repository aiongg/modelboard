import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { forkSession } from '@anthropic-ai/claude-agent-sdk';
import {
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  localIoDeps,
  makeUseCases,
  NO_GIT,
  NO_GITHUB,
  NO_QUOTA,
  NO_TEXT_SEARCH,
  NodeFileSystem,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import type { Repositories, UseCases } from '@modelboard/core';
import { newAgentId, newMessageId, newProjectId, newRewindId, newTaskId } from '@modelboard/shared';
import type { AgentEntry, AgentId, EntryId, ProjectEvent, Timestamp } from '@modelboard/shared';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentRecords } from '../src/sessions/agent-records.ts';
import { makeTranscriptFork } from '../src/sessions/fork.ts';
import type { SessionForker } from '../src/sessions/fork.ts';
import { classifyForkError, UnforkableSessionError } from '../src/sessions/fork-errors.ts';
import { makeRewind } from '../src/sessions/rewind.ts';
import { AgentSessionFiles } from '../src/sessions/session-files.ts';
import { TranscriptService } from '../src/sessions/transcript-service.ts';
import { transcriptPath } from '../src/sessions/transcripts.ts';
import { assistantLine, jsonl, text, userLine } from './session-fixtures.ts';

const S1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const U1 = '00000000-0000-4000-9000-000000000001';
const A1 = '00000000-0000-4000-9000-000000000002';
const U2 = '00000000-0000-4000-9000-000000000003';
const A2 = '00000000-0000-4000-9000-000000000004';
const NOW = '2026-01-02T03:04:05.000Z' as Timestamp;

/** The SDK's own fork, in this process: it only copies files, under CLAUDE_CONFIG_DIR. */
const inProcessForker: SessionForker = async ({
  sessionId,
  dir,
  upToMessageId,
  configDir,
  title,
}) => {
  const previous = process.env['CLAUDE_CONFIG_DIR'];
  process.env['CLAUDE_CONFIG_DIR'] = configDir;
  try {
    return (await forkSession(sessionId, { dir, upToMessageId, title })).sessionId;
  } catch (err) {
    throw classifyForkError(err);
  } finally {
    if (previous === undefined) delete process.env['CLAUDE_CONFIG_DIR'];
    else process.env['CLAUDE_CONFIG_DIR'] = previous;
  }
};

let home: string;
let cwd: string;
let db: ReturnType<typeof createDatabase>['db'];
let repos: Repositories;
let useCases: UseCases;
let service: TranscriptService;
let records: AgentRecords;
let events: ProjectEvent[];
const configDir = () => join(home, 'acct-a');

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'modelboard-fork-'));
  cwd = join(home, 'proj');
  mkdirSync(cwd);
  db = createDatabase({ dialect: 'sqlite', path: ':memory:' }).db;
  await runMigrations({ db, dialect: 'sqlite' });
  repos = createRepositories(db);
  const tx = new KyselyTransactionRunner({ db, dialect: 'sqlite' });
  const logger = pino({ level: 'silent' });
  const configDirs = () => Promise.resolve([configDir()]);
  service = new TranscriptService({
    repos,
    tx,
    configDirs,
    liveTail: () => Promise.resolve(null),
    logger,
  });
  events = [];
  const publisher = { publish: (_: unknown, event: ProjectEvent) => void events.push(event) };
  useCases = makeUseCases({
    repos,
    tx,
    clock: systemClock,
    events: publisher,
    boardEvents: { publishBoard: () => undefined },
    ...localIoDeps(repos, {
      fs: new NodeFileSystem(home),
      git: NO_GIT,
      github: NO_GITHUB,
      textSearch: NO_TEXT_SEARCH,
    }),
    accounts: { list: () => Promise.resolve([]), configDir: () => Promise.resolve(home) },
    quota: NO_QUOTA,
    transcripts: service,
  });
  records = new AgentRecords(
    repos,
    publisher,
    systemClock,
    new AgentSessionFiles(repos, systemClock, configDirs, logger),
  );
});

afterEach(async () => {
  await db.destroy();
  rmSync(home, { recursive: true, force: true });
});

const sessionDir = () => dirname(transcriptPath(configDir(), cwd, S1));

/** A session of a task whose conversation has two turns, the first ended by a turn result. */
const seedOriginal = async (): Promise<{ originalId: AgentId; taskId: string }> => {
  const { project } = await useCases.projects.openProject({ id: newProjectId(), path: cwd });
  const { task } = await useCases.tasks.createTask(
    project.id,
    { id: newTaskId(), title: 'Fork me' },
    'owner',
  );
  const { agent } = await useCases.taskSessions.startSession(
    task.id,
    { sessionId: newAgentId(), messageId: newMessageId(), role: 'implementer' },
    'owner',
  );
  mkdirSync(sessionDir(), { recursive: true });
  writeFileSync(
    transcriptPath(configDir(), cwd, S1),
    jsonl([
      userLine('first', {}, U1),
      { ...assistantLine('msg_1', text('One'), A1), parentUuid: U1 },
      userLine('second', { parentUuid: A1 }, U2),
      { ...assistantLine('msg_2', text('Two'), A2), parentUuid: U2 },
    ]),
  );
  await repos.sessions.upsert(agent.id, S1, NOW, configDir());
  await records.updateRuntime(agent.id, () => ({ claudeSessionId: S1 }));
  const mark = { agentId: agent.id, sessionOrdinal: 1, blockIndex: null, createdAt: NOW };
  // The first message's mark; the second has none, so its line's uuid is its id.
  await repos.marks.insert({
    ...mark,
    id: U1 as EntryId,
    kind: 'user_message',
    afterEntryId: null,
    claudeUuid: U1,
    blockIndex: 0,
    data: { source: 'user' },
  });
  const turnResult = (afterEntryId: string) => ({
    ...mark,
    id: `turn-${afterEntryId}` as EntryId,
    kind: 'turn_result' as const,
    afterEntryId: afterEntryId as EntryId,
    claudeUuid: null,
    data: {
      durationMs: 5,
      isError: false,
      stopReason: 'end_turn',
      error: null,
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: 0,
    },
  });
  await repos.marks.insert(turnResult('msg_1:0'));
  await repos.marks.insert(turnResult('msg_2:0'));
  return { originalId: agent.id, taskId: task.id };
};

const shown = (entries: readonly AgentEntry[]) =>
  entries.map((e) =>
    e.kind === 'user_message' || e.kind === 'assistant_text' ? `${e.kind}:${e.text}` : e.kind,
  );

const makeFork = (forker: SessionForker) =>
  makeTranscriptFork({
    repos,
    tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
    records,
    clock: systemClock,
    configDirs: () => Promise.resolve([configDir()]),
    transcript: (id) => service.listAll(id),
    forker,
    logger: pino({ level: 'silent' }),
  });

describe('forking a chat', () => {
  it('holds the conversation before the message, once', async () => {
    const { originalId, taskId } = await seedOriginal();
    const originalEntries = shown(await service.listAll(originalId));
    expect(originalEntries).toEqual([
      'user_message:first',
      'assistant_text:One',
      'turn_result',
      'user_message:second',
      'assistant_text:Two',
      'turn_result',
    ]);
    const forkTranscript = makeFork(inProcessForker);
    const input = { agentId: newAgentId(), entryId: U2 as EntryId };

    const { agent, created } = await useCases.agents.forkAgent(originalId, input);
    await forkTranscript(agent.id);

    expect(created).toBe(true);
    expect(agent).toMatchObject({
      taskId,
      role: 'implementer',
      parentAgentId: originalId,
      forkedFrom: { agentId: originalId, entryId: U2 },
      pendingPickup: { agentId: originalId, fork: true },
    });
    const started = events.flatMap((e) =>
      e.type === 'task.event' && e.event.type === 'session_started' ? [e.event.payload] : [],
    );
    expect(started).toContainEqual(expect.objectContaining({ sessionId: agent.id }));
    const forked = await service.listAll(agent.id);
    expect(shown(forked)).toEqual(['user_message:first', 'assistant_text:One', 'turn_result']);
    expect(forked.every((e) => e.id !== U1 && !e.id.startsWith('turn-'))).toBe(true);
    const stored = await repos.agents.findById(agent.id);
    expect(stored?.claudeSessionId).not.toBeNull();
    expect(stored?.claudeSessionId).not.toBe(S1);

    // The original stays as it was, and a repeat changes nothing.
    expect(shown(await service.listAll(originalId))).toEqual(originalEntries);
    const files = readdirSync(sessionDir()).sort();
    const again = await useCases.agents.forkAgent(originalId, input);
    await forkTranscript(agent.id);
    expect(again).toMatchObject({ created: false, agent: { id: agent.id } });
    expect(readdirSync(sessionDir()).sort()).toEqual(files);
    expect(await service.listAll(agent.id)).toEqual(forked);
    expect(await repos.sessions.listByAgent(agent.id)).toHaveLength(1);

    // The first message carries the note as stored, even after the original's later turns.
    await records.updateRuntime(originalId, () => ({
      lastActivityAt: new Date(Date.now() + 60_000).toISOString() as Timestamp,
    }));
    const taken = await useCases.agents.takePickup(agent.id);
    expect(taken?.pickup).toEqual(taken?.stored);
    expect(taken?.pickup).toMatchObject({ fork: true, firstRequest: null });
    expect(taken?.pickup.context).toMatch(/^<forked_chat title="Fork me[^"]*" agent_id=/);
    expect(taken?.pickup.context).toContain('This conversation was forked from the chat');
  });

  it('keeps the session another process recorded first', async () => {
    const { originalId } = await seedOriginal();
    const input = { agentId: newAgentId(), entryId: U2 as EntryId };
    const { agent } = await useCases.agents.forkAgent(originalId, input);
    // The other process (the fork's worker) records its copy while this one is still forking.
    const other = makeFork(inProcessForker);
    let lost = '';
    await makeFork(async (request) => {
      await other(agent.id);
      lost = await inProcessForker(request);
      return lost;
    })(agent.id);

    const sessions = await repos.sessions.listByAgent(agent.id);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.claudeSessionId).not.toBe(lost);
    expect((await repos.agents.findById(agent.id))?.claudeSessionId).toBe(
      sessions[0]?.claudeSessionId,
    );
    expect(shown(await service.listAll(agent.id))).toEqual([
      'user_message:first',
      'assistant_text:One',
      'turn_result',
    ]);
  });

  it('starts fresh, once, when the SDK cannot fork the session', async () => {
    const { originalId } = await seedOriginal();
    const input = { agentId: newAgentId(), entryId: U2 as EntryId };
    const { agent } = await useCases.agents.forkAgent(originalId, input);
    let calls = 0;
    const forkTranscript = makeFork(() => {
      calls++;
      return Promise.reject(new UnforkableSessionError('Message x not found in session y'));
    });

    await forkTranscript(agent.id);
    await forkTranscript(agent.id);

    expect(calls).toBe(1);
    expect(await repos.sessions.listByAgent(agent.id)).toEqual([]);
    expect(shown(await service.listAll(agent.id))).toEqual(['notice']);
  });
});

describe('rewinding a chat', () => {
  const makeRewinder = (stopped: AgentId[]) =>
    makeRewind({
      repos,
      records,
      clock: systemClock,
      configDirs: () => Promise.resolve([configDir()]),
      transcript: (id) => service.listAll(id),
      forker: inProcessForker,
      stopWorker: (id) => {
        stopped.push(id);
        return Promise.resolve();
      },
      logger: pino({ level: 'silent' }),
    });

  it('leaves out the message and what followed, and continues from before it', async () => {
    const { originalId } = await seedOriginal();
    const before = await service.listAll(originalId);
    const stopped: AgentId[] = [];
    const rewind = makeRewinder(stopped);
    const input = { rewindId: newRewindId(), entryId: U2 as EntryId };

    const agent = await rewind(originalId, input);

    expect(stopped).toEqual([originalId]);
    const sessionId = agent.claudeSessionId;
    expect(sessionId).not.toBeNull();
    expect(sessionId).not.toBe(S1);
    expect(agent.rewinds).toMatchObject([{ id: input.rewindId, entryId: U2, untilOrdinal: 2 }]);
    const kept = await service.listAll(originalId);
    expect(shown(kept)).toEqual(['user_message:first', 'assistant_text:One', 'turn_result']);
    // What stays keeps its place.
    expect(kept).toEqual(before.slice(0, 3));

    // The conversation goes on in the copy: a notice before its next line, then a turn.
    await records.notice(originalId, 'Model changed');
    const path = transcriptPath(configDir(), cwd, sessionId ?? '');
    const copied = readFileSync(path, 'utf8').trim().split('\n');
    const last = (JSON.parse(copied.at(-1) ?? '{}') as { uuid: string }).uuid;
    const U3 = '00000000-0000-4000-9000-000000000005';
    appendFileSync(
      path,
      jsonl([
        userLine('again', { parentUuid: last }, U3),
        { ...assistantLine('msg_3', text('Three')), parentUuid: U3 },
      ]),
    );
    expect(shown(await service.listAll(originalId))).toEqual([
      'user_message:first',
      'assistant_text:One',
      'turn_result',
      'notice',
      'user_message:again',
      'assistant_text:Three',
    ]);

    // A repeat changes nothing; a rewind to the first message leaves no conversation.
    expect((await rewind(originalId, input)).rewinds).toHaveLength(1);
    const emptied = await rewind(originalId, { rewindId: newRewindId(), entryId: U1 as EntryId });
    expect(emptied.claudeSessionId).toBeNull();
    expect(emptied.rewinds.at(-1)).toMatchObject({ untilOrdinal: 3, copiedBytes: 0 });
    expect(await service.listAll(originalId)).toEqual([]);
  });

  it('refuses what is not a message the owner sent', async () => {
    const { originalId } = await seedOriginal();
    const rewind = makeRewinder([]);
    await expect(
      rewind(originalId, { rewindId: newRewindId(), entryId: 'msg_1:0' as EntryId }),
    ).rejects.toThrow(/Only a message the owner sent/);
  });
});
