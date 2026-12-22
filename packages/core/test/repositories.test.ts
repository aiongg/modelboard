import {
  DEFAULT_AGENT_TITLE,
  DEFAULT_SETTINGS,
  newAgentId,
  newBoardId,
  newItemId,
  newProjectId,
  NOT_A_CARD,
} from '@modelboard/shared';
import type {
  AgentId,
  Board,
  BoardItem,
  EntryId,
  PickupSnapshot,
  Timestamp,
  Project,
} from '@modelboard/shared';
import { sql } from 'kysely';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAgent } from '../src/domain/agent.ts';
import { createRepositories, KyselyTransactionRunner } from '../src/index.ts';
import type {
  AgentMark,
  AgentMarkDraft,
  AgentSession,
  DatabaseDialect,
  Repositories,
} from '../src/index.ts';
import { openTestDatabase, testDialects } from './database.ts';
import type { TestDatabase } from './database.ts';

// The same assertions on every engine: what one stores, the other stores alike.

const open: TestDatabase[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((d) => d.close()));
});

const setup = async (dialect: DatabaseDialect) => {
  const database = await openTestDatabase(dialect);
  open.push(database);
  const logger = { warn: vi.fn() };
  return {
    database,
    logger,
    repos: createRepositories(database.db, logger),
    tx: new KyselyTransactionRunner(database),
  };
};

const time = (n: number): Timestamp =>
  new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString() as Timestamp;

let keys = 0;
/** A unique project key: AA, AB, … */
const nextKey = (): string => {
  const n = keys++;
  return String.fromCharCode(65 + (Math.floor(n / 26) % 26), 65 + (n % 26));
};

const project = (path: string, fields: Partial<Project> = {}): Project => {
  const key = fields.key ?? nextKey();
  return {
    id: newProjectId(),
    path,
    key,
    numberingProjectId: null,
    taskKey: key,
    color: 'blue',
    remotes: [],
    machineId: null,
    open: true,
    tabIndex: 0,
    deletedAt: null,
    createdAt: time(0),
    lastOpenedAt: time(0),
    ...fields,
  };
};

/** A project with its board. */
const seedBoard = async (repos: Repositories, path = '/w'): Promise<Board> => {
  const w = project(path);
  const board: Board = {
    id: newBoardId(),
    projectId: w.id,
    createdAt: time(0),
    updatedAt: time(0),
  };
  await repos.projects.insert(w);
  await repos.boards.insert(board);
  return board;
};

const note = (board: Board, fields: Partial<BoardItem> = {}): BoardItem =>
  ({
    id: newItemId(),
    boardId: board.id,
    kind: 'note',
    ...NOT_A_CARD,
    x: 1.5,
    y: -2.25,
    width: 200,
    height: 150,
    z: 1,
    data: { text: 'hi', color: 'yellow' },
    createdAt: time(0),
    updatedAt: time(0),
    ...fields,
  }) as BoardItem;

const agentOn = (board: Board, n = 0) =>
  buildAgent(
    {
      id: newAgentId(),
      projectId: board.projectId,
      title: DEFAULT_AGENT_TITLE,
      model: 'sonnet',
      effort: 'medium',
      account: null,
      parentAgentId: null,
    },
    time(n),
  );

const mark = (
  agentId: AgentId,
  id: string,
  fields: Partial<AgentMarkDraft> = {},
): AgentMarkDraft => ({
  id: id as EntryId,
  agentId,
  kind: 'notice',
  sessionOrdinal: 1,
  afterEntryId: null,
  claudeUuid: null,
  blockIndex: null,
  data: { text: id },
  createdAt: time(0),
  ...fields,
});

const rejects = async (promise: Promise<unknown>): Promise<void> => {
  await expect(promise).rejects.toThrow();
};

describe.each(testDialects)('repositories on %s', (dialect) => {
  it('projects: store, find, order and the highest open tab', async () => {
    const { repos } = await setup(dialect);
    expect(await repos.projects.list()).toEqual([]);
    expect(await repos.projects.maxTabIndex()).toBeNull();

    const a = project('/a', { tabIndex: 3, lastOpenedAt: time(1) });
    const b = project('/b', { tabIndex: 7, open: false, lastOpenedAt: time(2) });
    const c = project('/c', { tabIndex: 1, lastOpenedAt: time(2) });
    for (const w of [a, b, c]) await repos.projects.insert(w);

    expect(await repos.projects.findById(a.id)).toEqual(a);
    expect(await repos.projects.findByPath(null, '/b')).toEqual(b);
    expect(await repos.projects.findByPath(null, '/nope')).toBeUndefined();
    const sameTime = [b, c].sort((x, y) => (x.id < y.id ? -1 : 1));
    expect(await repos.projects.list()).toEqual([...sameTime, a]);
    const onMac = project('/m', { machineId: 'mac' });
    await repos.projects.insert(onMac);
    expect(await repos.projects.findByPath('mac', '/m')).toEqual(onMac);
    expect(await repos.projects.findByPath(null, '/m')).toBeUndefined();
    expect(await repos.projects.findByPath('mac', '/b')).toBeUndefined();
    expect(await repos.projects.maxTabIndex()).toBe(3);

    await repos.projects.update({ ...b, open: true, tabIndex: 9 });
    expect(await repos.projects.findById(b.id)).toMatchObject({ open: true, tabIndex: 9 });
    expect(await repos.projects.maxTabIndex()).toBe(9);

    await rejects(repos.projects.insert(project('/a')));
    await rejects(repos.projects.insert({ ...a, path: '/other' }));
  });

  it('projects: a colour from the grown palette keeps one of the first eight in `color`', async () => {
    const { repos, database } = await setup(dialect);
    const w = project('/w', { color: 'indigo' });
    await repos.projects.insert(w);
    const stored = await database.db
      .selectFrom('projects')
      .select(['color', 'palette_color'])
      .executeTakeFirstOrThrow();
    expect(stored).toEqual({ color: 'blue', palette_color: 'indigo' });
    expect(await repos.projects.findById(w.id)).toEqual(w);

    // A write from a release before the palette grew leaves `palette_color` null.
    await database.db.updateTable('projects').set({ color: 'red', palette_color: null }).execute();
    expect(await repos.projects.findById(w.id)).toMatchObject({ color: 'red' });
  });

  it('boards: one per project', async () => {
    const { repos } = await setup(dialect);
    const board = await seedBoard(repos);
    expect(await repos.boards.findById(board.id)).toEqual(board);
    expect(await repos.boards.findByProject(board.projectId)).toEqual(board);
    expect(await repos.boards.findById(newBoardId())).toBeUndefined();
    await rejects(repos.boards.insert({ ...board, id: newBoardId() }));
  });

  it('items: store, order back to front, update and delete', async () => {
    const { repos, database } = await setup(dialect);
    const board = await seedBoard(repos);
    expect(await repos.items.maxZ(board.id)).toBeNull();
    expect(await repos.items.listByProject(board.projectId)).toEqual([]);

    const top = note(board, { z: 5 });
    const early = note(board, { z: 2, createdAt: time(1) });
    const late = note(board, { z: 2, createdAt: time(2) });
    const back = note(board, { z: -3 });
    for (const item of [top, late, early, back]) await repos.items.insert(item);

    expect(await repos.items.listByProject(board.projectId)).toEqual([back, early, late, top]);
    expect(await repos.items.findById(top.id)).toEqual({
      item: top,
      projectId: board.projectId,
    });
    expect(await repos.items.maxZ(board.id)).toBe(5);

    const moved = {
      ...top,
      x: -0.125,
      width: 321,
      data: { text: 'there', color: 'blue' },
      updatedAt: time(9),
    } as BoardItem;
    await repos.items.update(moved);
    expect((await repos.items.findById(top.id))?.item).toEqual(moved);

    await rejects(repos.items.insert(top));

    await repos.items.delete(top.id);
    await repos.items.delete(top.id);
    expect(await repos.items.findById(top.id)).toBeUndefined();

    // A kind this release does not know is left out of listings, and not found.
    const unknownId = newItemId();
    await database.db
      .insertInto('board_items')
      .values({
        id: unknownId,
        board_id: board.id,
        kind: 'hologram',
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        z: 9,
        data: '{}',
        agent_id: null,
        created_at: time(0),
        updated_at: time(0),
      })
      .execute();
    const warnings: object[] = [];
    const logged = createRepositories(database.db, { warn: (d) => warnings.push(d) });
    expect((await logged.items.listByProject(board.projectId)).map((i) => i.id)).toEqual([
      back.id,
      early.id,
      late.id,
    ]);
    expect(await logged.items.findById(unknownId)).toBeUndefined();
    expect(await logged.items.maxZ(board.id)).toBe(9);
  });

  it('agents: store, list by project, status and activity', async () => {
    const { repos } = await setup(dialect);
    const board = await seedBoard(repos);
    const other = await seedBoard(repos, '/other');
    const first = agentOn(board, 1);
    const second = { ...agentOn(board, 2), parentAgentId: first.id };
    const elsewhere = agentOn(other, 0);
    const closed = agentOn(board, 3);
    for (const a of [first, second, elsewhere, closed]) await repos.agents.insert(a);

    expect(await repos.agents.findById(second.id)).toEqual(second);
    expect(await repos.agents.findById(newAgentId())).toBeUndefined();
    expect(await repos.agents.listByProject(board.projectId)).toEqual([first, second, closed]);
    expect(await repos.agents.listByStatus([])).toEqual([]);
    expect(await repos.agents.listActivity(100)).toEqual([]);

    const usage = {
      inputTokens: 3_000_000_000,
      outputTokens: 7,
      cacheReadTokens: 2 ** 40,
      cacheWriteTokens: 0,
      costUsd: 12.345678,
    };
    const runtime = {
      ...first,
      claudeSessionId: 's-1',
      status: 'running' as const,
      turnStartedAt: time(5),
      lastActivityAt: time(6),
      usage,
      context: { usedTokens: 150_000, maxTokens: 200_000 },
      handoff: { turnStartedAt: time(5), afterActivityAt: time(4), manual: true },
    };
    await repos.agents.updateRuntime(first.id, runtime, time(7));
    const stored = await repos.agents.findById(first.id);
    expect(stored).toEqual({ ...runtime, updatedAt: time(7) });
    expect(typeof stored?.usage.inputTokens).toBe('number');
    await repos.agents.updateRuntime(
      closed.id,
      { ...closed, status: 'awaiting_permission' },
      time(7),
    );

    expect(
      (await repos.agents.listByStatus(['running', 'awaiting_permission'])).map((a) => a.id),
    ).toEqual([first.id, closed.id]);
    expect(await repos.agents.listActivity(100)).toEqual([
      expect.objectContaining({ id: first.id, status: 'running', handoff: runtime.handoff }),
      expect.objectContaining({ id: closed.id, status: 'awaiting_permission' }),
    ]);
    // Only the newest chats count; an agent waiting for a permission decision always does.
    expect((await repos.agents.listActivity(1)).map((a) => a.id)).toEqual([first.id, closed.id]);
    await repos.agents.updateRuntime(closed.id, { ...closed, status: 'idle' }, time(7));
    expect((await repos.agents.listActivity(1)).map((a) => a.id)).toEqual([first.id]);
    await repos.agents.updateRuntime(
      closed.id,
      { ...closed, status: 'awaiting_permission' },
      time(7),
    );

    await repos.agents.updateConfig(
      second.id,
      { title: 'T', model: 'opus', effort: 'high', account: 'acc' },
      time(8),
    );
    expect(await repos.agents.findById(second.id)).toMatchObject({
      title: 'T',
      model: 'opus',
      effort: 'high',
      account: 'acc',
      status: 'idle',
      updatedAt: time(8),
    });
    expect(await repos.agents.setTitleIfDefault(second.id, 'Ignored', time(9))).toBeUndefined();
    expect(await repos.agents.setTitleIfDefault(closed.id, 'Named', time(9))).toMatchObject({
      title: 'Named',
    });

    await rejects(repos.agents.insert(first));
  });

  it('agents: handoff due and pending pickups', async () => {
    const { repos } = await setup(dialect);
    const board = await seedBoard(repos);
    const due = agentOn(board);
    const notDue = agentOn(board);
    for (const a of [due, notDue]) {
      await repos.agents.insert(a);
    }
    const idle = (lastActivityAt: Timestamp, usedTokens: number) => ({
      ...due,
      status: 'idle' as const,
      turnStartedAt: time(1),
      lastActivityAt,
      context: { usedTokens, maxTokens: 200_000 },
    });
    await repos.agents.updateRuntime(due.id, idle(time(10), 160_000), time(10));
    await repos.agents.updateRuntime(notDue.id, idle(time(10), 10), time(10));
    expect(
      (
        await repos.agents.listHandoffDue({
          endedBefore: time(20),
          endedAfter: time(5),
          minContextTokens: 150_000,
        })
      ).map((a) => a.id),
    ).toEqual([due.id]);
    // A closed chat gets no automatic handoff.
    await repos.agents.setClosed(due.id, time(11), time(11));
    expect(
      await repos.agents.listHandoffDue({
        endedBefore: time(20),
        endedAfter: time(5),
        minContextTokens: 150_000,
      }),
    ).toEqual([]);
    await repos.agents.setClosed(due.id, null, time(12));

    const pickup: PickupSnapshot = {
      agentId: notDue.id,
      itemId: null,
      title: 'Old',
      context: 'ctx',
      firstRequest: null,
      fork: false,
    };
    const waiting = agentOn(board);
    await repos.agents.insert(waiting, pickup);
    expect(await repos.agents.findPendingPickup(waiting.id)).toEqual(pickup);
    expect((await repos.agents.findById(waiting.id))?.pendingPickup).toEqual({
      agentId: notDue.id,
      itemId: null,
      title: 'Old',
      fork: false,
    });
    await repos.agents.setPendingPickup(waiting.id, null, time(11));
    expect(await repos.agents.findPendingPickup(waiting.id)).toBeNull();
    expect(await repos.agents.findPendingPickup(newAgentId())).toBeNull();
  });

  it('marks: number per agent, patch, and list by agents', async () => {
    const { repos } = await setup(dialect);
    const board = await seedBoard(repos);
    const a = agentOn(board);
    const b = agentOn(board);
    for (const x of [a, b]) await repos.agents.insert(x);

    expect((await repos.marks.insert(mark(a.id, 'a1'))).seq).toBe(1);
    expect((await repos.marks.insert(mark(b.id, 'b1'))).seq).toBe(1);
    const a2 = await repos.marks.insert(
      mark(a.id, 'a2', { kind: 'user_message', sessionOrdinal: null }),
    );
    expect(a2).toEqual({
      ...mark(a.id, 'a2', { kind: 'user_message', sessionOrdinal: null }),
      seq: 2,
    });
    await rejects(repos.marks.insert(mark(a.id, 'a1')));

    expect(await repos.marks.update('a2' as EntryId, {})).toEqual(a2);
    const patched = await repos.marks.update('a2' as EntryId, {
      sessionOrdinal: 3,
      afterEntryId: 'a1' as EntryId,
      data: { text: 'x', n: 1.5 },
    });
    expect(patched).toEqual({
      ...a2,
      sessionOrdinal: 3,
      afterEntryId: 'a1',
      data: { text: 'x', n: 1.5 },
    });
    expect(await repos.marks.update('nope' as EntryId, { sessionOrdinal: 1 })).toBeUndefined();

    await repos.marks.setClaudeRef('a2' as EntryId, 'uuid-1', 0);
    expect(await repos.marks.findById('a2' as EntryId)).toMatchObject({
      claudeUuid: 'uuid-1',
      blockIndex: 0,
    });
    expect(await repos.marks.findById('nope' as EntryId)).toBeUndefined();

    expect((await repos.marks.listByAgent(a.id)).map((m) => m.id)).toEqual(['a1', 'a2']);
    const missing = newAgentId();
    const byAgent = await repos.marks.listByAgents([a.id, b.id, missing]);
    expect([...byAgent.keys()]).toEqual([a.id, b.id, missing]);
    expect(byAgent.get(a.id)?.map((m) => m.seq)).toEqual([1, 2]);
    expect(byAgent.get(b.id)?.map((m) => m.id)).toEqual(['b1']);
    expect(byAgent.get(missing)).toEqual([]);
    expect((await repos.marks.listByAgents([])).size).toBe(0);
  });

  it('sessions: upsert numbers new sessions and returns known ones', async () => {
    const { repos } = await setup(dialect);
    const board = await seedBoard(repos);
    const a = agentOn(board);
    const b = agentOn(board);
    for (const x of [a, b]) await repos.agents.insert(x);

    const first = await repos.sessions.upsert(a.id, 's-1', time(1));
    expect(first).toEqual({
      agentId: a.id,
      ordinal: 1,
      claudeSessionId: 's-1',
      configDir: null,
      createdAt: time(1),
    });
    expect(await repos.sessions.upsert(a.id, 's-1', time(5), '/ignored')).toEqual(first);
    expect(await repos.sessions.upsert(a.id, 's-2', time(2), '/cfg')).toMatchObject({
      ordinal: 2,
      configDir: '/cfg',
    });
    expect((await repos.sessions.upsert(b.id, 's-1', time(3))).ordinal).toBe(1);

    await repos.sessions.setConfigDir(a.id, 1, '/set');
    expect(await repos.sessions.listByAgent(a.id)).toEqual([
      { ...first, configDir: '/set' },
      expect.objectContaining({ ordinal: 2, claudeSessionId: 's-2' }),
    ]);
    expect(await repos.sessions.listByAgent(newAgentId())).toEqual([]);
  });

  it('legacy entries: list in order, delete in chunks, and name agents with rows', async () => {
    const { repos, database } = await setup(dialect);
    const board = await seedBoard(repos);
    const a = agentOn(board);
    const b = agentOn(board);
    for (const x of [a, b]) await repos.agents.insert(x);
    const rows = [
      ...Array.from({ length: 1200 }, (_, n) => ({ agent: a.id, seq: 1200 - n })),
      { agent: b.id, seq: 1 },
    ];
    await database.db
      .insertInto('agent_entries')
      .values(
        rows.map(({ agent, seq }) => ({
          id: `${agent}-${String(seq)}`,
          agent_id: agent,
          seq,
          kind: 'notice',
          data: JSON.stringify({ text: String(seq) }),
          created_at: time(0),
        })),
      )
      .execute();

    const listed = await repos.legacyEntries.listByAgent(a.id);
    expect(listed).toHaveLength(1200);
    expect(listed[0]).toEqual({
      id: `${a.id}-1`,
      agentId: a.id,
      seq: 1,
      kind: 'notice',
      text: '1',
      createdAt: time(0),
    });
    expect(listed.map((e) => e.seq)).toEqual(listed.map((_, n) => n + 1));
    expect((await repos.legacyEntries.agentIdsWithEntries()).sort()).toEqual([a.id, b.id].sort());

    await repos.legacyEntries.deleteByIds(listed.slice(0, 1199).map((e) => e.id));
    await repos.legacyEntries.deleteByIds([]);
    expect((await repos.legacyEntries.listByAgent(a.id)).map((e) => e.seq)).toEqual([1200]);
  });

  it('settings: defaults, round trip, and a stored value that no longer fits', async () => {
    const { repos, database } = await setup(dialect);
    expect(await repos.settings.get()).toEqual(DEFAULT_SETTINGS);
    const changed = {
      ...DEFAULT_SETTINGS,
      coldAfterMinutes: 12,
      coldContextTokens: 123_456,
      autoHandoff: false,
      accountLabels: { work: 'Work' },
    };
    await repos.settings.save(changed);
    await repos.settings.save(changed);
    expect(await repos.settings.get()).toEqual(changed);

    await database.db
      .updateTable('settings')
      .set({ value: JSON.stringify('not a number') })
      .where('key', '=', 'coldAfterMinutes')
      .execute();
    expect((await repos.settings.get()).coldAfterMinutes).toBe(DEFAULT_SETTINGS.coldAfterMinutes);

    expect(await repos.settings.jobDone('backfill')).toBe(false);
    await repos.settings.markJobDone('backfill', time(1));
    await repos.settings.markJobDone('backfill', time(2));
    expect(await repos.settings.jobDone('backfill')).toBe(true);
    expect((await repos.settings.get()).coldAfterMinutes).toBe(DEFAULT_SETTINGS.coldAfterMinutes);
  });

  it('github summaries: one per item, replaced on save, listed for the numbers asked', async () => {
    const { repos } = await setup(dialect);
    const summary = (number: number, text: string, n: number) => ({
      repo: 'o/r',
      number,
      contentKey: `k${String(n)}`,
      text,
      model: 'm',
      createdAt: time(n),
    });
    expect(await repos.githubSummaries.list('o/r', [])).toEqual([]);
    await repos.githubSummaries.save(summary(1, 'first', 1));
    await repos.githubSummaries.save(summary(2, 'other', 2));
    await repos.githubSummaries.save({ ...summary(1, 'other repo', 3), repo: 'o/s' });
    await repos.githubSummaries.save(summary(1, 'again', 4));
    expect(await repos.githubSummaries.list('o/r', [1, 3])).toEqual([summary(1, 'again', 4)]);
    const both = await repos.githubSummaries.list('o/r', [1, 2]);
    expect(both.map((s) => s.text).sort()).toEqual(['again', 'other']);
  });

  it('replicas: applied twice or in overlapping batches, the rows come out the same', async () => {
    type Op =
      | { mark: AgentMark }
      | { session: AgentSession }
      | { runtime: Parameters<Repositories['agents']['updateRuntime']>[1]; at: Timestamp };
    const agentId = newAgentId();
    const replicaMark = (id: string, seq: number, text: string): AgentMark => ({
      ...mark(agentId, id, { data: { text } }),
      seq,
    });
    const session = (ordinal: number, configDir: string | null): AgentSession => ({
      agentId,
      ordinal,
      claudeSessionId: `s${String(ordinal)}`,
      configDir,
      createdAt: time(ordinal),
    });
    const runtime = (n: number) => ({
      claudeSessionId: `s${String(n)}`,
      status: 'running' as const,
      turnStartedAt: time(n),
      backgroundJobs: n,
      backgroundTasks: [],
      waitingPrompts: n,
      lastActivityAt: time(n),
      usage: {
        inputTokens: n,
        outputTokens: n,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: n / 10,
      },
      context: { usedTokens: n, maxTokens: 1000 },
      handoff: null,
    });
    const ops: Op[] = [
      { session: session(1, null) },
      { mark: replicaMark('m1', 1, 'one') },
      { runtime: runtime(1), at: time(1) },
      { mark: replicaMark('m2', 2, 'two') },
      { session: session(1, '/c') },
      { mark: replicaMark('m1', 1, 'one, edited') },
      { session: session(2, '/c') },
      { mark: replicaMark('m3', 3, 'three') },
      { runtime: runtime(2), at: time(2) },
    ];
    const apply = async (repos: Repositories, batch: readonly Op[]) => {
      for (const op of batch) {
        if ('mark' in op) await repos.marks.putReplica(op.mark);
        else if ('session' in op) await repos.sessions.putReplica(op.session);
        else await repos.agents.updateRuntime(agentId, op.runtime, op.at);
      }
    };
    const rowsAfter = async (batches: readonly (readonly Op[])[]) => {
      const { repos } = await setup(dialect);
      const board = await seedBoard(repos);
      await repos.agents.insert({ ...agentOn(board), id: agentId });
      for (const batch of batches) await apply(repos, batch);
      return {
        marks: await repos.marks.listByAgent(agentId),
        sessions: await repos.sessions.listByAgent(agentId),
        agent: { ...(await repos.agents.findById(agentId)), projectId: undefined },
      };
    };
    const once = await rowsAfter([ops]);
    expect(once.marks.map((m) => [m.id, m.seq, m.data['text']])).toEqual([
      ['m1', 1, 'one, edited'],
      ['m2', 2, 'two'],
      ['m3', 3, 'three'],
    ]);
    expect(once.sessions.map((x) => [x.ordinal, x.configDir])).toEqual([
      [1, '/c'],
      [2, '/c'],
    ]);
    expect(once.agent.backgroundJobs).toBe(2);
    expect(once.agent.waitingPrompts).toBe(2);
    expect(await rowsAfter([ops, ops])).toEqual(once);
    for (const [end, start] of [
      [3, 0],
      [5, 2],
      [7, 4],
    ] as const) {
      // A replay after a dropped link sends again ops the hub already applied.
      expect(await rowsAfter([ops.slice(0, end), ops.slice(start)])).toEqual(once);
    }
  });

  it('replicas: a mark keeps its seq and displaces the mark that held it', async () => {
    const { repos, logger } = await setup(dialect);
    const agent = agentOn(await seedBoard(repos));
    await repos.agents.insert(agent);
    await repos.marks.putReplica({ ...mark(agent.id, 'r5'), seq: 5 });
    expect((await repos.marks.findById('r5' as EntryId))?.seq).toBe(5);
    expect((await repos.marks.insert(mark(agent.id, 'h6'))).seq).toBe(6);

    await repos.marks.putReplica({ ...mark(agent.id, 'r6'), seq: 6 });
    expect((await repos.marks.listByAgent(agent.id)).map((m) => [m.id, m.seq])).toEqual([
      ['r5', 5],
      ['r6', 6],
    ]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0]?.[0]).toMatchObject({ kept: 'r6', deleted: ['h6'] });

    // A session id held at another ordinal gives way the same way.
    await repos.sessions.upsert(agent.id, 's', time(1));
    await repos.sessions.putReplica({
      agentId: agent.id,
      ordinal: 2,
      claudeSessionId: 's',
      configDir: null,
      createdAt: time(1),
    });
    expect((await repos.sessions.listByAgent(agent.id)).map((x) => x.ordinal)).toEqual([2]);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('outbox: a seq is never reused, even after every row is deleted', async () => {
    const { database } = await setup(dialect);
    const db = database.db;
    const op = (id: string) => ({
      id,
      tbl: 'agents',
      op: 'update',
      key: 'a',
      row: '{}',
      schema: 23,
      at: time(0),
    });
    const put = async (id: string) =>
      (await db.insertInto('outbox').values(op(id)).returning('seq').executeTakeFirstOrThrow()).seq;
    expect(await put('1')).toBe(1);
    expect(await put('2')).toBe(2);
    await sql`delete from outbox`.execute(db);
    expect(await put('3')).toBe(3);
  });

  it('transactions: commit together, roll back on error, read their own writes', async () => {
    const { repos, tx, database } = await setup(dialect);
    const board = await seedBoard(repos);
    const kept = note(board);
    const result = await tx.run(async (r) => {
      await r.items.insert(kept);
      return (await r.items.findById(kept.id))?.item;
    });
    expect(result).toEqual(kept);

    const lost = note(board);
    const agent = agentOn(board);
    await expect(
      tx.run(async (r) => {
        await r.agents.insert(agent);
        await r.items.insert(lost);
        await r.marks.insert(mark(agent.id, 'm'));
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await repos.items.findById(lost.id)).toBeUndefined();
    expect(await repos.agents.findById(agent.id)).toBeUndefined();
    expect(await repos.marks.findById('m' as EntryId)).toBeUndefined();

    // A failing statement rolls back what the transaction wrote before it.
    const before = note(board);
    await rejects(
      tx.run(async (r) => {
        await r.items.insert(before);
        await r.items.insert(kept);
      }),
    );
    expect(await repos.items.findById(before.id)).toBeUndefined();

    const { rows } = await sql<{ n: number }>`select count(*) as n from board_items`.execute(
      database.db,
    );
    expect(rows[0]?.n).toBe(1);
  });
});
