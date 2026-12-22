import {
  DEFAULT_AGENT_TITLE,
  DEFAULT_TASK_TITLE,
  EMPTY_USAGE,
  newAgentId,
  newAskId,
  newBoardId,
  newMessageId,
  newItemId,
  newProjectId,
  newTaskId,
} from '@modelboard/shared';
import type {
  Agent,
  AgentId,
  BoardEvent,
  ProjectEvent,
  ProjectId,
  StartTaskSessionInput,
  TaskId,
  Timestamp,
} from '@modelboard/shared';
import { mkdirSync } from 'node:fs';
import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  STARTS_PER_TREE_PER_HOUR,
  makeBoardSlotUseCases,
  makeUseCases,
  runMigrations,
} from '../src/index.ts';
import { up as upTaskChats } from '../src/infrastructure/db/migrations/0018_task_chats.ts';
import { up as upPickupTaskSessions } from '../src/infrastructure/db/migrations/0036_pickup_task_sessions.ts';
import type { UseCases } from '../src/index.ts';
import { openTestDatabase } from './database.ts';
import type { TestDatabase } from './database.ts';
import { testUseCases } from './use-cases.ts';
import type { TestUseCases } from './use-cases.ts';

let database: TestDatabase;
let t: TestUseCases;
let useCases: UseCases;
let published: ProjectEvent[];
let boardPublished: BoardEvent[];
let projectId: ProjectId;

beforeEach(async () => {
  database = await openTestDatabase();
  t = testUseCases(database);
  published = [];
  boardPublished = [];
  useCases = makeUseCases({
    ...t.deps,
    events: { publish: (_projectId, event) => published.push(event) },
    boardEvents: { publishBoard: (event) => boardPublished.push(event) },
  });
  ({
    project: { id: projectId },
  } = await useCases.projects.openProject({ id: newProjectId(), path: `${t.home}/proj` }));
});

afterEach(async () => {
  t.cleanup();
  await database.close();
});

const create = async (title: string, more: { parentId?: TaskId; ownerReview?: boolean } = {}) =>
  (await useCases.tasks.createTask(projectId, { id: newTaskId(), title, ...more }, 'owner')).task;

/** A session of `taskId`, written as the agent host would. */
const session = async (taskId: TaskId | null, more: Partial<Agent> = {}): Promise<AgentId> => {
  const now = new Date().toISOString() as Timestamp;
  const agent: Agent = {
    id: newAgentId(),
    projectId,
    taskId,
    role: null,
    title: 'Session',
    model: 'opus',
    effort: 'high',
    account: null,
    parentAgentId: null,
    claudeSessionId: null,
    status: 'idle',
    turnStartedAt: null,
    backgroundJobs: 0,
    backgroundTasks: [],
    waitingPrompts: 0,
    lastActivityAt: null,
    usage: EMPTY_USAGE,
    context: null,
    handoff: null,
    pendingPickup: null,
    forkedFrom: null,
    rewinds: [],
    freshStart: null,
    closedAt: null,
    createdAt: now,
    updatedAt: now,
    ...more,
  };
  await t.deps.repos.agents.insert(agent);
  return agent.id;
};

const card = async (taskId: TaskId, kind: 'note' | 'diff') => {
  const { board } = await useCases.projects.getBoardSnapshot(projectId);
  const { item } = await useCases.items.createItem(board.id, { id: newItemId(), kind, taskId });
  return item.id;
};

describe('migration 0012', () => {
  it('gives existing projects unique keys and colours', async () => {
    const db = await openTestDatabase('sqlite', { migrate: false });
    try {
      await runMigrations(db, '0011_projects');
      for (const [i, path] of ['/srv/sushi-stt', '/srv/sushi-sync', '/srv/learn'].entries()) {
        const at = `2026-01-0${String(i + 1)}T00:00:00.000Z`;
        await sql`
          insert into projects (id, path, open, tab_index, created_at, last_opened_at)
          values (${newProjectId()}, ${path}, 0, null, ${at}, ${at})
        `.execute(db.db);
      }
      await runMigrations(db);
      const { rows } = await sql<{ key: string; color: string; next_task_number: number }>`
        select key, color, next_task_number from projects order by path
      `.execute(db.db);
      expect(rows.map((r) => r.key)).toEqual(['LR', 'SS', 'SH']);
      expect(new Set(rows.map((r) => r.color)).size).toBe(3);
      expect(rows.every((r) => r.next_task_number === 1)).toBe(true);
    } finally {
      await db.close();
    }
  });
});

describe('creating tasks', () => {
  it('numbers tasks per project without collisions, also when created at once', async () => {
    const tasks = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((title) => create(title)));
    expect(tasks.map((x) => x.number).sort()).toEqual([1, 2, 3, 4, 5]);
    const id = newTaskId();
    const first = await useCases.tasks.createTask(projectId, { id, title: 'f' }, 'owner');
    const retry = await useCases.tasks.createTask(projectId, { id, title: 'f' }, 'owner');
    expect(first.task.number).toBe(6);
    expect(retry).toMatchObject({ created: false, task: { number: 6 } });
    expect((await create('g')).number).toBe(7);
  });

  it('creates the brief as the first note card and publishes each change', async () => {
    const { task, brief } = await useCases.tasks.createTask(
      projectId,
      { id: newTaskId(), title: 'Plan', brief: 'Do the thing' },
      'owner',
    );
    expect(brief).toMatchObject({ kind: 'note', taskId: task.id, data: { text: 'Do the thing' } });
    expect(published.map((e) => e.type)).toEqual(
      expect.arrayContaining(['task.upserted', 'card.upserted', 'task.event']),
    );
    const detail = await useCases.tasks.getTask(task.id);
    expect(detail.cards.map((c) => c.id)).toEqual([brief?.id]);
  });

  it('makes the creating session’s task the requester', async () => {
    const parent = await create('Parent');
    const agent = await session(parent.id);
    const { task } = await useCases.tasks.createTask(
      projectId,
      { id: newTaskId(), title: 'Child', parentId: parent.id },
      agent,
    );
    expect(task).toMatchObject({ requesterId: parent.id, parentId: parent.id, createdBy: agent });
  });
});

describe('one numbering per repo', () => {
  /** Opens a project at `name` with key `key`. */
  const open = async (name: string, key: string): Promise<ProjectId> => {
    mkdirSync(`${t.home}/${name}`, { recursive: true });
    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: `${t.home}/${name}`,
    });
    await useCases.projects.updateProject(project.id, { key });
    return project.id;
  };
  const createIn = async (project: ProjectId, title: string, parentId?: TaskId) =>
    (await useCases.tasks.createTask(project, { id: newTaskId(), title, parentId }, 'owner')).task;
  /** Makes `project` take its task numbers and key from `numbering`. */
  const numberBy = async (project: ProjectId, numbering: ProjectId): Promise<void> => {
    const found = await t.deps.repos.projects.findById(project);
    if (!found) throw new Error('no project');
    await t.deps.repos.projects.update({ ...found, numberingProjectId: numbering });
  };

  it('a project numbered by CG creates CG-n tasks from CG’s counter, and its sub-tasks follow', async () => {
    const cg = await open('cg', 'CG');
    const joined = await open('joined', 'CGM');
    await numberBy(joined, cg);
    expect(await t.deps.repos.projects.findById(joined)).toMatchObject({
      key: 'CGM',
      taskKey: 'CG',
      numberingProjectId: cg,
    });
    await createIn(cg, 'one');
    const cgSub = await createIn(cg, 'one.1', (await createIn(cg, 'two')).id);
    const three = await createIn(joined, 'three');
    const sub = await createIn(joined, 'three.1', three.id);
    expect(three).toMatchObject({ projectId: joined, number: 3, path: '3' });
    expect(sub).toMatchObject({ path: '3.1', number: cgSub.number + 1 });
    expect((await createIn(cg, 'four')).number).toBe(4);
    const packet = await useCases.taskSessions.packet(three.id, false);
    expect(packet).toContain('CG-3');

    // Renaming CG renames the joined project's task keys.
    published = [];
    await useCases.projects.updateProject(cg, { key: 'CGX' });
    expect(published).toContainEqual(
      expect.objectContaining({
        type: 'project.upserted',
        project: expect.objectContaining({ id: joined, taskKey: 'CGX' }) as unknown,
      }),
    );
  });

  it('findByKey returns the exact CG-3 first, then a task elsewhere whose alias is CG-3', async () => {
    const cg = await open('cg', 'CG');
    const other = await open('other', 'OT');
    const aliased = await createIn(other, 'was CG-3');
    await t.deps.repos.tasks.update({ ...aliased, aliases: ['CG-3'] });
    await createIn(cg, 'one');
    await createIn(cg, 'two');
    const exact = await createIn(cg, 'three');
    const found = await t.deps.repos.tasks.findByKey('CG', '3');
    expect(found.map((x) => x.id)).toEqual([exact.id, aliased.id]);
    const hits = await useCases.search.search('CG-3');
    expect(hits.slice(0, 2).map((h) => [h.id, h.snippet])).toEqual([
      [exact.id, 'CG-3'],
      [aliased.id, 'OT-1'],
    ]);
  });
});

describe('task feed', () => {
  it('lists open tasks with their sessions and briefs, and chats apart from sessions', async () => {
    const open = (
      await useCases.tasks.createTask(
        projectId,
        { id: newTaskId(), title: 'Open', brief: 'The brief' },
        'owner',
      )
    ).task;
    const closed = await create('Closed');
    await useCases.tasks.closeTask(
      closed.id,
      { outcome: 'dropped', summary: '', evidence: [] },
      'owner',
    );
    const sessionId = await session(open.id);
    const chatId = await session(null);

    const feed = await useCases.tasks.readFeed();
    expect(feed.tasks.map((x) => x.id)).toEqual([open.id]);
    expect(feed.sessions.map((x) => x.id)).toEqual([sessionId]);
    expect(feed.chats.map((x) => x.id)).toEqual([chatId]);
    expect(feed.briefs).toMatchObject([{ taskId: open.id, text: 'The brief' }]);
    expect(Object.keys(feed.chats[0] ?? {})).not.toContain('usage');
  });
});

describe('closing rules', () => {
  it('lets the owner close anything, once, closing open sub-tasks with it', async () => {
    const parent = await create('Parent');
    const child = await create('Child', { parentId: parent.id });
    const closed = await useCases.tasks.closeTask(
      parent.id,
      { outcome: 'done', summary: '', evidence: [] },
      'owner',
    );
    expect(closed).toMatchObject({ lifecycle: 'done', closedBy: 'owner' });
    const { task: below, journal } = await useCases.tasks.getTask(child.id);
    expect(below).toMatchObject({
      lifecycle: 'done',
      closedBy: 'owner',
      closeSummary: `Closed with PR-${String(parent.number)}`,
    });
    expect(journal.map((e) => e.type)).toEqual(['created', 'lifecycle_changed']);
    const events = published.length;
    await useCases.tasks.closeTask(
      parent.id,
      { outcome: 'done', summary: '', evidence: [] },
      'owner',
    );
    expect(published.length).toBe(events);
  });

  it('holds a session to a summary, closed sub-tasks and a reason to drop', async () => {
    const task = await create('Task');
    const agent = await session(task.id);
    const close = (outcome: 'done' | 'dropped', evidence: string[], summary = 'Done') =>
      useCases.tasks.closeTask(task.id, { outcome, summary, evidence: evidence as never }, agent);

    await expect(close('done', [], '')).rejects.toThrow(/evidence in the summary/);
    const note = await card(task.id, 'note');
    await expect(close('done', [note])).rejects.toThrow(/not evidence/);
    await expect(close('dropped', [], '')).rejects.toThrow(/reason/);

    const child = await create('Child', { parentId: task.id });
    const diff = await card(child.id, 'diff');
    await expect(close('done', [diff])).rejects.toThrow(/sub-task/);
    await useCases.tasks.closeTask(
      child.id,
      { outcome: 'dropped', summary: 'x', evidence: [] },
      'owner',
    );
    // Evidence from the subtree counts.
    expect(await close('done', [diff])).toMatchObject({ lifecycle: 'done', closedBy: agent });
  });

  it('lets a session close as done with the evidence in the summary and no cards', async () => {
    const task = await create('Task');
    const agent = await session(task.id);
    const closed = await useCases.tasks.closeTask(
      task.id,
      { outcome: 'done', summary: 'Commit abc123; pnpm check passes', evidence: [] },
      agent,
    );
    expect(closed).toMatchObject({ lifecycle: 'done', closeEvidence: [], closedBy: agent });
  });

  it('refuses a session of an unrelated task', async () => {
    const task = await create('Task');
    const other = await session((await create('Other')).id);
    await expect(
      useCases.tasks.closeTask(task.id, { outcome: 'dropped', summary: 'x', evidence: [] }, other),
    ).rejects.toThrow(/own task/);
  });

  it('lets a session close a task below its own that a chat created', async () => {
    const parent = await create('Parent');
    const child = await create('Child', { parentId: parent.id });
    const chat = await session(null);
    const { task: grandchild } = await useCases.tasks.createTask(
      projectId,
      { id: newTaskId(), title: 'Grandchild', parentId: child.id },
      chat,
    );
    expect(grandchild).toMatchObject({ requesterId: null, createdBy: chat });
    const drop = { outcome: 'dropped' as const, summary: 'x', evidence: [] };

    const unrelated = await session((await create('Other')).id);
    await expect(useCases.tasks.closeTask(grandchild.id, drop, unrelated)).rejects.toThrow(
      /one below it/,
    );
    const closed = await useCases.tasks.closeTask(grandchild.id, drop, await session(parent.id));
    expect(closed).toMatchObject({ lifecycle: 'dropped' });
  });

  it('puts an ownerReview task to the owner instead of closing it', async () => {
    const task = await create('Task', { ownerReview: true });
    const agent = await session(task.id);
    const diff = await card(task.id, 'diff');
    const reviewed = await useCases.tasks.closeTask(
      task.id,
      { outcome: 'done', summary: 'Done', evidence: [diff] },
      agent,
    );
    expect(reviewed).toMatchObject({
      lifecycle: 'open',
      review: { outcome: 'done', requestedBy: agent },
    });
    const reopened = await useCases.tasks.reopenTask(task.id, 'Not yet', 'owner');
    expect(reopened.review).toBeNull();
  });

  it('takes a closed task off the board', async () => {
    const task = await create('Task');
    const board = makeBoardSlotUseCases({
      repos: t.deps.repos,
      tx: t.deps.tx,
      clock: t.deps.clock,
      events: { publishBoard: () => undefined },
    });
    const ref = { kind: 'task' as const, id: task.id };
    await board.place(ref, 0);
    await useCases.tasks.closeTask(
      task.id,
      { outcome: 'dropped', summary: 'x', evidence: [] },
      'owner',
    );
    expect(await board.listSlots()).toEqual([]);
    expect(boardPublished).toEqual([{ type: 'board.slots', slots: [] }]);
    await expect(board.place(ref, 0)).rejects.toThrow(/closed/);
  });
});

describe('dependencies', () => {
  it('rejects a loop across several tasks', async () => {
    const [a, b, c] = [await create('A'), await create('B'), await create('C')];
    await useCases.tasks.setDependencies(a.id, [b.id], 'owner');
    await useCases.tasks.setDependencies(b.id, [c.id], 'owner');
    await expect(useCases.tasks.setDependencies(c.id, [a.id], 'owner')).rejects.toThrow(/loop/);
    const listed = await useCases.tasks.listTasks(projectId, 'open');
    expect(listed.dependencies).toHaveLength(2);
  });
});

describe('merging tasks', () => {
  const at = (minute: number) => `2026-01-01T00:0${String(minute)}:00.000Z` as Timestamp;

  it('moves sessions, cards, asks, sub-tasks and dependencies, and lifts a target below the source', async () => {
    const top = await create('Top');
    const source = await create('Source', { parentId: top.id });
    const target = await create('Target', { parentId: source.id });
    const other = await create('Other child', { parentId: source.id });
    const own = await create('Own child', { parentId: target.id });
    const [waitsOnSource, sourceWaitsOn] = [await create('Waits'), await create('Needed')];
    await useCases.tasks.setDependencies(waitsOnSource.id, [source.id], 'owner');
    await useCases.tasks.setDependencies(source.id, [sourceWaitsOn.id, target.id], 'owner');
    const old = await session(source.id, { status: 'running', createdAt: at(1) });
    const live = await session(target.id, { status: 'running', createdAt: at(2) });
    const newer = await session(source.id, { status: 'running', createdAt: at(3) });
    // The source's note is older than the target's brief, which stays the brief.
    const note = await card(source.id, 'note');
    const brief = await card(target.id, 'note');
    const { ask } = await useCases.tasks.openAsk(
      {
        id: newAskId(),
        taskId: source.id,
        sessionId: null,
        kind: 'question',
        text: 'Which?',
        options: [],
        defaultOptionId: null,
        blocking: true,
        whileWaiting: null,
      },
      'owner',
    );
    const board = makeBoardSlotUseCases({
      repos: t.deps.repos,
      tx: t.deps.tx,
      clock: t.deps.clock,
      events: { publishBoard: () => undefined },
    });
    await board.place({ kind: 'task', id: source.id }, 2);
    published.length = 0;

    const { task, merged, stop } = await useCases.tasks.mergeTask(source.id, target.id, 'owner');
    const key = (await useCases.projects.getProject(projectId)).key;
    expect(merged).toMatchObject({
      lifecycle: 'dropped',
      mergedInto: target.id,
      closeSummary: `Merged into ${key}-1.2`,
    });
    // The target takes a key in the source's place; the sub-tasks follow it.
    expect(task).toMatchObject({
      parentId: top.id,
      path: '1.2',
      aliases: [`${key}-1.1`, `${key}-1.1.1`],
    });
    const below = await useCases.tasks.getTask(own.id);
    expect(below.task.path).toBe('1.2.1');
    expect((await useCases.tasks.getTask(other.id)).task.path).toBe('1.2.2');
    // The source's chats join the target's; its busy ones stop.
    expect(stop).toEqual([old, newer]);

    const detail = await useCases.tasks.getTask(target.id);
    expect(detail.sessions.map((s) => s.id)).toEqual([old, live, newer]);
    expect(detail.sessions.every((s) => s.closedAt === null)).toBe(true);
    expect(detail.cards.map((c) => c.id)).toEqual([brief, note]);
    expect(detail.asks.map((a) => a.id)).toEqual([ask.id]);
    expect(detail.children.map((c) => c.id)).toEqual([own.id, other.id]);
    expect(detail.dependsOn.map((d) => d.id)).toEqual([sourceWaitsOn.id]);
    expect(detail.journal.find((e) => e.type === 'merged')?.payload).toMatchObject({
      from: source.id,
    });
    const { dependencies } = await useCases.tasks.listTasks(projectId, 'all');
    expect(dependencies.map((d) => [d.taskId, d.dependsOnId]).sort()).toEqual(
      [
        [waitsOnSource.id, target.id],
        [target.id, sourceWaitsOn.id],
      ].sort(),
    );
    expect(await board.listSlots()).toMatchObject([
      { index: 2, ref: { kind: 'task', id: target.id } },
    ]);
    expect(published).toContainEqual({ type: 'task.upserted', task: merged });
    const movedSession = published.find((e) => e.type === 'agent.upserted' && e.agent.id === old);
    expect(movedSession).toMatchObject({ agent: { taskId: target.id } });

    // A retry changes nothing but lists the busy sessions to stop again; merging again
    // elsewhere, or across projects, is refused.
    published.length = 0;
    const retried = await useCases.tasks.mergeTask(source.id, target.id, 'owner');
    expect(retried.task).toEqual(task);
    expect(retried.stop).toEqual([old, newer]);
    expect(published).toEqual([]);
    await expect(useCases.tasks.mergeTask(source.id, other.id, 'owner')).rejects.toThrow(/another/);
    mkdirSync(`${t.home}/elsewhere`, { recursive: true });
    const { project: elsewhere } = await useCases.projects.openProject({
      id: newProjectId(),
      path: `${t.home}/elsewhere`,
    });
    const stranger = (
      await useCases.tasks.createTask(elsewhere.id, { id: newTaskId(), title: 'X' }, 'owner')
    ).task;
    await expect(useCases.tasks.mergeTask(stranger.id, target.id, 'owner')).rejects.toThrow(
      /one project/,
    );
  });

  it('lets a session merge only tasks it may close', async () => {
    const mine = await create('Mine');
    const caller = await session(mine.id, { status: 'running', createdAt: at(1) });
    const requested = (
      await useCases.tasks.createTask(projectId, { id: newTaskId(), title: 'Dup' }, caller)
    ).task;
    const newer = await session(requested.id, { status: 'running', createdAt: at(2) });
    const unrelated = await create('Unrelated');
    await expect(useCases.tasks.mergeTask(unrelated.id, mine.id, caller)).rejects.toThrow(
      /only its own task/,
    );
    const reviewed = await create('Reviewed', { parentId: mine.id, ownerReview: true });
    await expect(useCases.tasks.mergeTask(reviewed.id, mine.id, caller)).rejects.toThrow(
      /owner reviews/,
    );
    const { stop } = await useCases.tasks.mergeTask(requested.id, mine.id, caller);
    expect(stop).toEqual([newer]);
    const { sessions } = await useCases.tasks.getTask(mine.id);
    expect(sessions.map((s) => s.id)).toEqual([caller, newer]);
  });

  it('lets a session merge the task above its own into its own', async () => {
    const parent = await create('Plan');
    const child = await create('Lead', { parentId: parent.id });
    const caller = await session(child.id, { status: 'running', createdAt: at(1) });
    const sibling = await create('Sibling', { parentId: parent.id });
    await expect(useCases.tasks.mergeTask(parent.id, sibling.id, caller)).rejects.toThrow(
      /only its own task/,
    );
    const { task } = await useCases.tasks.mergeTask(parent.id, child.id, caller);
    expect(task.parentId).toBeNull();
  });

  it('refuses a merge whose dependencies would form a loop', async () => {
    const [source, target, middle] = [await create('S'), await create('T'), await create('M')];
    await useCases.tasks.setDependencies(source.id, [middle.id], 'owner');
    await useCases.tasks.setDependencies(middle.id, [target.id], 'owner');
    await expect(useCases.tasks.mergeTask(source.id, target.id, 'owner')).rejects.toThrow(/loop/);
    expect(await useCases.tasks.getTask(source.id)).toMatchObject({
      task: { lifecycle: 'open', mergedInto: null },
    });
  });
});

describe('asks', () => {
  it('sends a sub-task’s ask to its requester, who answers or escalates it', async () => {
    const parent = await create('Parent');
    const parentSession = await session(parent.id);
    const child = (
      await useCases.tasks.createTask(projectId, { id: newTaskId(), title: 'Child' }, parentSession)
    ).task;
    const open = (kind: 'question' | 'approval') =>
      useCases.tasks.openAsk(
        {
          id: newAskId(),
          taskId: child.id,
          sessionId: null,
          kind,
          text: 'Which one?',
          options: [
            { id: 'a', label: 'A', consequence: null },
            { id: 'b', label: 'B', consequence: null },
          ],
          defaultOptionId: 'a',
          blocking: true,
          whileWaiting: null,
        },
        'system',
      );
    const { ask } = await open('question');
    expect(ask.audience).toBe('requester');
    expect((await open('approval')).ask.audience).toBe('owner');

    const answer = { optionId: 'b', text: '' };
    const answered = await useCases.tasks.answerAsk(ask.id, answer, parentSession);
    expect(answered).toMatchObject({ answer, answeredBy: parentSession });
    await useCases.tasks.answerAsk(ask.id, answer, 'owner');
    await expect(
      useCases.tasks.answerAsk(ask.id, { optionId: 'a', text: '' }, 'owner'),
    ).rejects.toThrow(/already answered/);

    const second = (await open('question')).ask;
    const escalated = await useCases.tasks.escalateAsk(
      second.id,
      'Owner should decide',
      parentSession,
    );
    expect(escalated).toMatchObject({
      audience: 'owner',
      escalation: { note: 'Owner should decide' },
    });
  });
});

describe('the review fixes', () => {
  it('lists the dependency targets, closed and in other projects, for Waiting', async () => {
    mkdirSync(`${t.home}/other`);
    const other = await useCases.projects.openProject({
      id: newProjectId(),
      path: `${t.home}/other`,
    });
    const elsewhere = (
      await useCases.tasks.createTask(other.project.id, { id: newTaskId(), title: 'X' }, 'owner')
    ).task;
    const done = await create('Done');
    await useCases.tasks.closeTask(
      done.id,
      { outcome: 'done', summary: '', evidence: [] },
      'owner',
    );
    const waiting = await create('Waiting');
    await useCases.tasks.setDependencies(waiting.id, [done.id, elsewhere.id], 'owner');

    const listed = await useCases.tasks.listTasks(projectId, 'open');
    expect(listed.dependsOn).toEqual(
      expect.arrayContaining([
        { id: done.id, projectId, lifecycle: 'done' },
        { id: elsewhere.id, projectId: other.project.id, lifecycle: 'open' },
      ]),
    );
    const open = new Set(listed.dependsOn.filter((d) => d.lifecycle === 'open').map((d) => d.id));
    const openDependencies = listed.dependencies.filter(
      (d) => d.taskId === waiting.id && open.has(d.dependsOnId),
    ).length;
    expect(openDependencies).toBe(1);
  });

  it('keeps cards off the canvas and returns the brief on a retried create', async () => {
    const input = { id: newTaskId(), title: 'T', brief: 'Brief' };
    const first = await useCases.tasks.createTask(projectId, input, 'owner');
    const again = await useCases.tasks.createTask(projectId, input, 'owner');
    expect(again.brief?.id).toBe(first.brief?.id);
    const { items } = await useCases.projects.getBoardSnapshot(projectId);
    expect(items).toEqual([]);
    expect(published.some((e) => e.type === 'board.item_upserted')).toBe(false);
    expect(published.some((e) => e.type === 'card.upserted')).toBe(true);
  });

  it('checks an ask’s options and session, and a chat slot', async () => {
    const task = await create('Task');
    const stranger = await session((await create('Other')).id);
    const ask = (over: object) =>
      useCases.tasks.openAsk(
        {
          id: newAskId(),
          taskId: task.id,
          sessionId: null,
          kind: 'question',
          text: '?',
          options: [],
          defaultOptionId: null,
          blocking: true,
          whileWaiting: null,
          ...over,
        },
        'system',
      );
    const option = { id: 'a', label: 'A', consequence: null };
    await expect(ask({ options: [option, option] })).rejects.toThrow(/unique/);
    await expect(ask({ sessionId: stranger })).rejects.toThrow(/not a session/);

    const board = makeBoardSlotUseCases({
      repos: t.deps.repos,
      tx: t.deps.tx,
      clock: t.deps.clock,
      events: { publishBoard: () => undefined },
    });
    await expect(board.place({ kind: 'chat', id: stranger }, 0)).rejects.toThrow(
      /session of a task/,
    );
  });

  it('turns the adopted chat’s board tile into the task’s', async () => {
    const task = await create('Task');
    const chatId = await session(null);
    const board = makeBoardSlotUseCases({
      repos: t.deps.repos,
      tx: t.deps.tx,
      clock: t.deps.clock,
      events: { publishBoard: () => undefined },
    });
    await board.place({ kind: 'chat', id: chatId }, 3);
    boardPublished.length = 0;
    await useCases.taskSessions.adopt(chatId, task.id, null);
    const slots = await board.listSlots();
    expect(slots).toMatchObject([{ index: 3, ref: { kind: 'task', id: task.id } }]);
    expect(boardPublished).toEqual([{ type: 'board.slots', slots }]);
  });

  it('a task made from a chat takes the chat’s title, before or after it joins', async () => {
    const { agents, tasks } = t.deps.repos;
    const now = new Date().toISOString() as Timestamp;
    // Made while the chat was untitled, by a release that copied the agent's default title.
    const legacy = await create(DEFAULT_AGENT_TITLE);
    const untitled = await session(null, { title: DEFAULT_AGENT_TITLE });
    await useCases.taskSessions.adopt(untitled, legacy.id, null);
    expect((await tasks.findById(legacy.id))?.title).toBe(DEFAULT_AGENT_TITLE);
    await agents.setTitleIfDefault(untitled, 'Stall bug', now);
    await tasks.setTitleIfDefault(legacy.id, 'Stall bug', now);
    expect((await tasks.findById(legacy.id))?.title).toBe('Stall bug');
    // The chat's title arrived before "Make a task" reached the server.
    const raced = await create(DEFAULT_TASK_TITLE);
    const titled = await session(null, { title: 'Disk check' });
    await useCases.taskSessions.adopt(titled, raced.id, null);
    expect((await tasks.findById(raced.id))?.title).toBe('Disk check');
  });

  it('opens a closed chat when it is adopted', async () => {
    const task = await create('Task');
    const chatId = await session(null);
    await useCases.agents.closeChat(chatId);
    const adopted = await useCases.taskSessions.adopt(chatId, task.id, null);
    expect(adopted).toMatchObject({ taskId: task.id, closedAt: null });
    expect(await useCases.agents.getAgent(chatId)).toMatchObject({ closedAt: null });
  });

  it('clears a stall when a turn ends, leaving fields not given alone', async () => {
    const task = await create('Task');
    const at = new Date().toISOString() as Timestamp;
    await useCases.tasks.recordTurn(task.id, {
      stall: { reason: 'error', at, detail: null, resetsAt: null },
    });
    const after = await useCases.tasks.recordTurn(task.id, {
      lastTurn: { kind: 'report', at, waitsOnChildren: false, proseQuestion: false },
      stall: undefined,
    });
    expect(after).toMatchObject({ stall: null, lastTurn: { kind: 'report' } });
  });

  it('gives a project written without a key a free one', async () => {
    const key = (await useCases.projects.getProject(projectId)).key;
    const id = newProjectId();
    const now = new Date().toISOString();
    await sql`
      insert into projects (id, path, open, tab_index, created_at, last_opened_at)
      values (${id}, ${`/srv/${key.toLowerCase()}x`}, 0, null, ${now}, ${now})
    `.execute(database.db);
    const [fixed] = await useCases.projects.assignMissingKeys();
    expect(fixed?.id).toBe(id);
    expect(fixed?.key).not.toBe(key);
    expect(await useCases.projects.assignMissingKeys()).toEqual([]);
  });
});

describe('task chats', () => {
  const start = (taskId: TaskId, more: Partial<StartTaskSessionInput> = {}) =>
    useCases.taskSessions.startSession(
      taskId,
      { sessionId: newAgentId(), messageId: newMessageId(), ...more },
      'owner',
    );

  it('a generated title renames a default-titled chat and task, and no other task', async () => {
    const fresh = await create(DEFAULT_TASK_TITLE);
    const named = await create('Fix the stall');
    const chat = await start(fresh.id, { message: { id: newMessageId(), text: 'Look at it' } });
    const other = await start(named.id, { message: { id: newMessageId(), text: 'Look' } });
    const { agents, tasks } = t.deps.repos;
    for (const agent of [chat.agent, other.agent]) {
      const titled = await agents.setTitleIfDefault(agent.id, 'Stall bug', agent.updatedAt);
      expect(titled?.title).toBe('Stall bug');
      await tasks.setTitleIfDefault(agent.taskId ?? fresh.id, 'Stall bug', agent.updatedAt);
    }
    expect((await tasks.findById(fresh.id))?.title).toBe('Stall bug');
    expect((await tasks.findById(named.id))?.title).toBe('Fix the stall');
  });

  it('starts a chat while another works, and a handoff continues one chat and closes it', async () => {
    const task = await create('Fix the stall');
    const first = await start(task.id, { message: { id: newMessageId(), text: 'Look at it' } });
    // The host titles it from the owner's message, not from the packet.
    expect(first.agent.title).toBe(DEFAULT_AGENT_TITLE);
    expect(first.message.titleText).toBe('');
    await t.deps.repos.agents.updateRuntime(
      first.agent.id,
      { ...first.agent, status: 'running' },
      first.agent.updatedAt,
    );
    await t.deps.repos.agents.setTitleIfDefault(first.agent.id, 'Stall bug', first.agent.updatedAt);

    const second = await start(task.id);
    expect(second.agent.title).toBe('Fix the stall');
    expect(second.message.titleText).toBeUndefined();

    const next = await start(task.id, { handoffFrom: first.agent.id });
    expect(next.agent.title).toBe('Stall bug (part 2)');
    await expect(start(task.id, { handoffFrom: first.agent.id })).rejects.toThrow(/handed off/);
    const after = await start(task.id, { handoffFrom: next.agent.id });
    expect(after.agent.title).toBe('Stall bug (part 3)');

    const sessions = await useCases.taskSessions.sessionsOf(task.id);
    const open = sessions.filter((s) => s.closedAt === null).map((s) => s.id);
    expect(open).toEqual([second.agent.id, after.agent.id]);
  });

  it('migration 0018 closes all but each task’s live session and drops the key from titles', async () => {
    const task = await create('Plan');
    const key = `${(await useCases.projects.getProject(projectId)).key}-${String(task.number)}`;
    const at = (minute: number) => `2026-01-01T00:0${String(minute)}:00.000Z` as Timestamp;
    const old = await session(task.id, { title: `${key} Plan`, createdAt: at(1) });
    const live = await session(task.id, { title: `${key} Plan`, createdAt: at(2) });
    await upTaskChats(database.db as unknown as Kysely<unknown>);
    const sessions = await useCases.taskSessions.sessionsOf(task.id);
    expect(sessions.map((s) => [s.id, s.title, s.closedAt])).toEqual([
      [old, 'Plan', at(2)],
      [live, 'Plan', null],
    ]);
  });

  it('a pickup from a session continues the task as after a handoff; a repeat returns it', async () => {
    const task = await create('Plan');
    const from = await session(task.id, { title: 'Plan (part 2)', role: 'implementer' });
    const input = { agentId: newAgentId() };
    const picked = await useCases.agents.pickUp(from, input);
    expect(picked.created).toBe(true);
    expect(picked.agent).toMatchObject({
      taskId: task.id,
      role: 'implementer',
      title: 'Plan (part 3)',
      parentAgentId: from,
      pendingPickup: { agentId: from },
    });
    expect((await useCases.agents.getAgent(from)).closedAt).not.toBeNull();
    const taken = await useCases.agents.takePickup(input.agentId);
    expect(taken?.pickup.context).toContain(
      await useCases.taskSessions.packet(task.id, true, null, undefined, from),
    );
    expect((await useCases.taskSessions.chatFor(task.id, from))?.id).toBe(input.agentId);

    const again = await useCases.agents.pickUp(from, input);
    expect(again).toMatchObject({ created: false, agent: { id: input.agentId } });
    const sessions = await useCases.taskSessions.sessionsOf(task.id);
    expect(sessions.map((s) => s.id)).toEqual([from, input.agentId]);
  });

  it('migration 0036 puts pickups from a session into its task and closes the session', async () => {
    const task = await create('Plan');
    const at = (minute: number) => `2026-01-01T00:0${String(minute)}:00.000Z` as Timestamp;
    const from = await session(task.id, { title: 'Plan', role: 'lead', createdAt: at(1) });
    const picked = await session(null, {
      title: 'Plan (cont.)',
      parentAgentId: from,
      createdAt: at(2),
    });
    const plain = await session(null, { title: 'Other', parentAgentId: from, createdAt: at(3) });
    const db = database.db as unknown as Kysely<unknown>;
    await upPickupTaskSessions(db);
    await upPickupTaskSessions(db);
    const sessions = await useCases.taskSessions.sessionsOf(task.id);
    expect(sessions.map((s) => [s.id, s.role, s.closedAt])).toEqual([
      [from, 'lead', at(2)],
      [picked, 'lead', null],
    ]);
    expect((await useCases.agents.getAgent(plain)).taskId).toBeNull();
  });
});

describe('session start rate', () => {
  it('limits an agent to the start budget per tree in a rolling hour; the owner is exempt', async () => {
    const at = (second: number) =>
      new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString() as Timestamp;
    let now = 59 * 60;
    const limited = makeUseCases({ ...t.deps, clock: { now: () => at(now) } });
    const top = await create('Lead');
    const kids: TaskId[] = [];
    for (let i = 0; i <= STARTS_PER_TREE_PER_HOUR + 1; i++) {
      kids.push((await create(`Part ${String(i)}`, { parentId: top.id })).id);
    }
    // The budget's worth started by agents, one a second from second 0.
    for (let i = 0; i < STARTS_PER_TREE_PER_HOUR; i++) {
      await session(kids[i] ?? null, { createdAt: at(i) });
    }
    const agent = await session(null);
    const start = (id: TaskId, actor: AgentId | 'owner') =>
      limited.taskSessions.startSession(
        id,
        { sessionId: newAgentId(), messageId: newMessageId() },
        actor,
      );
    const [next, other] = kids.slice(STARTS_PER_TREE_PER_HOUR) as [TaskId, TaskId];
    await expect(start(next, agent)).rejects.toThrow(
      `${String(STARTS_PER_TREE_PER_HOUR)} tasks of this tree started in the last hour`,
    );
    // The owner's start is exempt.
    await start(other, 'owner');
    // An hour and a second later the oldest start (second 0) is over an hour old.
    now = 60 * 60 + 1;
    await start(next, agent);
  });
});

describe('catch-ups', () => {
  it('writes the text, publishes it, and keeps the refresh cursor across writes', async () => {
    const task = await create('Catch me up');
    const agent = await session(task.id);
    expect(await useCases.tasks.getCatchup(task.id)).toBeNull();

    const written = await useCases.tasks.writeCatchup(task.id, '- decide X', agent);
    expect(published.at(-1)).toEqual({ type: 'task.catchup', catchup: written });
    expect(await useCases.tasks.getCatchup(task.id)).toEqual(written);
    expect(written).toMatchObject({ text: '- decide X', updatedBy: agent });

    const at = new Date().toISOString() as Timestamp;
    const stored = await t.deps.repos.taskCatchups.find(task.id);
    if (!stored) throw new Error('no catch-up stored');
    await t.deps.repos.taskCatchups.save({
      ...stored,
      covers: { chats: { [agent]: at }, until: at, subtasks: {} },
    });
    await useCases.tasks.writeCatchup(task.id, 'new text', 'owner');
    expect((await t.deps.repos.taskCatchups.find(task.id))?.covers).toEqual({
      chats: { [agent]: at },
      until: at,
      subtasks: {},
    });
    expect((await useCases.tasks.getTask(task.id)).catchup?.text).toBe('new text');
    await expect(useCases.tasks.writeCatchup(newTaskId(), 'x', 'owner')).rejects.toThrow();
  });
});

describe('accounts of agents on another machine', () => {
  it('leaves a new agent’s account to its machine, also when a hub session starts it', async () => {
    await useCases.settings.updateSettings({ defaultAccount: 'a' });
    const hub = await useCases.projects.getProject(projectId);
    const macId = newProjectId();
    await t.deps.repos.projects.insert({
      ...hub,
      id: macId,
      path: '/mac/proj',
      key: 'MC',
      taskKey: 'MC',
      machineId: 'mac',
    });
    const now = new Date().toISOString() as Timestamp;
    await t.deps.repos.boards.insert({
      id: newBoardId(),
      projectId: macId,
      createdAt: now,
      updatedAt: now,
    });
    const chat = (project: ProjectId) =>
      useCases.agents.createAgent(project, { agentId: newAgentId() });
    expect((await chat(projectId)).agent.account).toBe('a');
    expect((await chat(macId)).agent.account).toBeNull();

    const task = (await useCases.tasks.createTask(macId, { id: newTaskId(), title: 'T' }, 'owner'))
      .task;
    const startBy = async (caller: AgentId, taskId: TaskId) =>
      (
        await useCases.taskSessions.startSession(
          taskId,
          { sessionId: newAgentId(), messageId: newMessageId() },
          caller,
          { account: 'a' },
        )
      ).agent.account;
    expect(await startBy(await session(null, { account: 'a' }), task.id)).toBeNull();
    const other = (await useCases.tasks.createTask(macId, { id: newTaskId(), title: 'U' }, 'owner'))
      .task;
    const macCaller = await session(null, { projectId: macId, account: 'a' });
    expect(await startBy(macCaller, other.id)).toBe('a');
  });
});

describe('closing a chat of a task', () => {
  it('keeps the task open, and a message goes to an open chat before a closed one', async () => {
    const task = await create('Task');
    const at = (minute: number) => `2026-01-01T00:0${String(minute)}:00.000Z` as Timestamp;
    const first = await session(task.id, { createdAt: at(1) });
    const second = await session(task.id, { createdAt: at(2) });

    const closed = await useCases.agents.closeChat(second);
    expect(closed.closedAt).not.toBeNull();
    expect((await useCases.tasks.getTask(task.id)).task.lifecycle).toBe('open');

    // The closed chat was the preferred one: the open chat hears it, the closed one stays closed.
    expect((await useCases.taskSessions.chatFor(task.id, second))?.id).toBe(first);
    expect((await useCases.agents.getAgent(second)).closedAt).not.toBeNull();

    // With no open chat left, the chat asked for reopens, and so does the newest one.
    await useCases.agents.closeChat(first);
    expect((await useCases.taskSessions.chatFor(task.id, first))?.id).toBe(first);
    expect((await useCases.agents.getAgent(first)).closedAt).toBeNull();
    await useCases.agents.closeChat(first);
    expect((await useCases.taskSessions.chatFor(task.id, null))?.id).toBe(second);
    expect((await useCases.agents.getAgent(second)).closedAt).toBeNull();
  });
});
