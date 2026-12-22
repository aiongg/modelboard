import { EMPTY_USAGE, newAgentId, newItemId, newProjectId, newTaskId } from '@modelboard/shared';
import type { Agent, AgentId, ItemId, ProjectId, TaskId, Timestamp } from '@modelboard/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeUseCases } from '../src/index.ts';
import { NO_COVERS } from '../src/domain/catchup.ts';
import type { UseCases } from '../src/index.ts';
import { openTestDatabase } from './database.ts';
import type { TestDatabase } from './database.ts';
import { testUseCases } from './use-cases.ts';
import type { TestUseCases } from './use-cases.ts';
import { ftsQuery } from '../src/infrastructure/repositories/kysely-search-repository.ts';

let database: TestDatabase;
let t: TestUseCases;
let useCases: UseCases;
let projectId: ProjectId;

beforeEach(async () => {
  database = await openTestDatabase();
  t = testUseCases(database);
  useCases = makeUseCases(t.deps);
  ({
    project: { id: projectId },
  } = await useCases.projects.openProject({ id: newProjectId(), path: `${t.home}/proj` }));
});

afterEach(async () => {
  t.cleanup();
  await database.close();
});

const createTask = async (title: string, brief?: string) =>
  (
    await useCases.tasks.createTask(
      projectId,
      { id: newTaskId(), title, ...(brief !== undefined && { brief, briefItemId: newItemId() }) },
      'owner',
    )
  ).task;

const finding = async (taskId: TaskId, claim: string, evidence: string): Promise<ItemId> => {
  const { board } = await useCases.projects.getBoardSnapshot(projectId);
  const now = new Date().toISOString() as Timestamp;
  const id = newItemId();
  await t.deps.repos.items.insert({
    id,
    boardId: board.id,
    kind: 'finding',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    z: 0,
    data: { claim, evidence, confidence: 'high' },
    taskId,
    pinned: false,
    sourceSessionId: null,
    supersedesId: null,
    createdAt: now,
    updatedAt: now,
  });
  return id;
};

const chat = async (title: string, taskId: TaskId | null = null): Promise<AgentId> => {
  const now = new Date().toISOString() as Timestamp;
  const agent: Agent = {
    id: newAgentId(),
    projectId,
    taskId,
    role: null,
    title,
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
  };
  await t.deps.repos.agents.insert(agent);
  return agent.id;
};

const find = (q: string, project?: ProjectId) => useCases.search.search(q, project);

describe('search index', () => {
  it('finds a task by its catch-up text', async () => {
    const task = await createTask('Fix the login');
    await t.deps.repos.taskCatchups.save({
      taskId: task.id,
      text: 'Waiting on the zebra certificate',
      updatedAt: new Date().toISOString() as Timestamp,
      updatedBy: 'owner',
      covers: NO_COVERS,
      refreshStartedAt: null,
      refreshError: null,
    });
    expect((await find('zebra'))[0]).toMatchObject({ kind: 'task', id: task.id });
  });

  it('finds tasks by title, key and note text, and follows their edits', async () => {
    const task = await createTask('Fix the login', 'The session cookie expires too early');
    expect((await find('login')).map((h) => [h.kind, h.id])).toEqual([['task', task.id]]);
    expect((await find('cookie expires'))[0]).toMatchObject({ kind: 'task', id: task.id });
    expect((await find('PR-1'))[0]).toMatchObject({ kind: 'task', id: task.id });
    await useCases.tasks.updateTask(task.id, { title: 'Repair sign-in' }, 'owner');
    expect(await find('login')).toEqual([]);
    expect((await find('sign'))[0]).toMatchObject({ kind: 'task', title: 'Repair sign-in' });
  });

  it('moves a note card’s text to the other task’s document', async () => {
    const from = await createTask('Source task', 'Zebra crossing flicker');
    const to = await createTask('Target task');
    const found = await t.deps.repos.items.listByTasks([from.id]);
    const item = found.find((i) => i.kind === 'note');
    if (!item) throw new Error('no brief');
    expect((await find('zebra')).map((h) => h.id)).toEqual([from.id]);
    await t.deps.repos.items.update({ ...item, taskId: to.id });
    expect((await find('zebra')).map((h) => h.id)).toEqual([to.id]);
  });

  it('finds cards by their text and drops them when deleted', async () => {
    const task = await createTask('Stalled row');
    const id = await finding(task.id, 'Stalled rows lose their badge', 'screenshot shows grey dot');
    const hit = (await find('badge'))[0];
    expect(hit).toMatchObject({ kind: 'card', id, taskId: task.id, projectId });
    expect(hit?.title).toBe('Stalled rows lose their badge');
    expect(hit?.snippet).toContain('grey dot');
    await useCases.items.deleteItem(id);
    expect((await find('badge')).filter((h) => h.kind === 'card')).toEqual([]);
  });

  it('finds chats by title; a chat that becomes a task session leaves the index', async () => {
    const id = await chat('Investigate flaky deploy');
    expect((await find('flaky'))[0]).toMatchObject({ kind: 'chat', id });
    const task = await createTask('Deploy');
    await t.deps.repos.agents.setTask(id, task.id, null, new Date().toISOString() as Timestamp);
    expect(await find('flaky')).toEqual([]);
  });

  it('ranks a title match above a body match, matches prefixes, and scopes to a project', async () => {
    const other = await createTask('Notes', 'something about rendering');
    const title = await createTask('Rendering speed');
    const hits = await find('render');
    expect(hits.map((h) => h.id)).toEqual([title.id, other.id]);
    expect(await find('render', projectId)).toHaveLength(2);
    expect(await find('render', newProjectId())).toEqual([]);
  });

  it('ignores punctuation in the query instead of failing', async () => {
    await createTask('Fix "quotes" and (parens)');
    expect(await find('"quotes" AND (')).toHaveLength(1);
    expect(await find('***')).toEqual([]);
  });

  it('indexes text the card context hook adds', async () => {
    const task = await createTask('Shots');
    const id = await finding(task.id, 'Row looks off', 'see picture');
    await t.deps.repos.search.setCardContext(id, 'I captured the zebra stripes problem');
    expect((await find('zebra'))[0]).toMatchObject({ kind: 'card', id });
    await useCases.items.updateItem(id, { pinned: true });
    expect((await find('zebra'))[0]).toMatchObject({ kind: 'card', id });
  });
});

describe('ftsQuery', () => {
  it('makes every word a quoted prefix', () => {
    expect(ftsQuery('fix log-in')).toBe('"fix"* "log"* "in"*');
    expect(ftsQuery('  ')).toBeUndefined();
  });
});
