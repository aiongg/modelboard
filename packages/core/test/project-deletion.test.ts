import { EMPTY_USAGE, newAgentId, newProjectId, newTaskId } from '@modelboard/shared';
import type { Agent, ProjectEvent, ProjectId, Timestamp } from '@modelboard/shared';
import { mkdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeUseCases } from '../src/index.ts';
import type { UseCases } from '../src/index.ts';
import { openTestDatabase } from './database.ts';
import type { TestDatabase } from './database.ts';
import { testUseCases } from './use-cases.ts';
import type { TestUseCases } from './use-cases.ts';

let database: TestDatabase;
let t: TestUseCases;
let useCases: UseCases;
let published: ProjectEvent[];

beforeEach(async () => {
  database = await openTestDatabase();
  t = testUseCases(database);
  published = [];
  useCases = makeUseCases({
    ...t.deps,
    events: { publish: (_projectId, event) => published.push(event) },
  });
});

afterEach(async () => {
  t.cleanup();
  await database.close();
});

const open = async (name: string): Promise<ProjectId> => {
  mkdirSync(`${t.home}/${name}`, { recursive: true });
  const { project } = await useCases.projects.openProject({
    id: newProjectId(),
    path: `${t.home}/${name}`,
  });
  return project.id;
};

const chat = async (projectId: ProjectId, status: Agent['status']): Promise<void> => {
  const now = new Date().toISOString() as Timestamp;
  await t.deps.repos.agents.insert({
    id: newAgentId(),
    projectId,
    taskId: null,
    role: null,
    title: 'Chat',
    model: 'opus',
    effort: 'high',
    account: null,
    parentAgentId: null,
    claudeSessionId: null,
    status,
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
  });
};

describe('opening a deleted project’s folder', () => {
  it('brings the folder back with its history', async () => {
    const id = await open('proj');
    const task = (await useCases.tasks.createTask(id, { id: newTaskId(), title: 'Old' }, 'owner'))
      .task;
    await useCases.tasks.closeTask(
      task.id,
      { outcome: 'done', summary: 'ok', evidence: [] },
      'owner',
    );
    await useCases.projects.deleteProjects([id]);
    const { project, created } = await useCases.projects.openProject({
      id: newProjectId(),
      path: `${t.home}/proj`,
    });
    expect(created).toBe(false);
    expect(project).toMatchObject({ id, open: true, deletedAt: null });
    expect(await t.deps.repos.tasks.listByProject(id, 'closed')).toMatchObject([{ id: task.id }]);
  });
});

describe('deleting projects', () => {
  it('is refused with open tasks, naming how many', async () => {
    const id = await open('proj');
    await useCases.tasks.createTask(id, { id: newTaskId(), title: 'One' }, 'owner');
    await useCases.tasks.createTask(id, { id: newTaskId(), title: 'Two' }, 'owner');
    await expect(useCases.projects.deleteProjects([id])).rejects.toThrow('2 open tasks');
    expect((await useCases.projects.getProject(id)).deletedAt).toBeNull();
  });

  it('is refused with a running chat', async () => {
    const id = await open('proj');
    await chat(id, 'awaiting_permission');
    await expect(useCases.projects.deleteProjects([id])).rejects.toThrow('1 running chat');
  });

  it('hides the folders of the project together and keeps closed tasks; a repeat is harmless', async () => {
    const a = await open('a');
    const b = await open('b');
    const task = (await useCases.tasks.createTask(a, { id: newTaskId(), title: 'Done' }, 'owner'))
      .task;
    await useCases.tasks.closeTask(
      task.id,
      { outcome: 'done', summary: 'ok', evidence: [] },
      'owner',
    );
    const deleted = await useCases.projects.deleteProjects([a, b]);
    expect(deleted.map((p) => p.id).sort()).toEqual([a, b].sort());
    expect(deleted.every((p) => p.deletedAt !== null && !p.open)).toBe(true);
    expect(await t.deps.repos.tasks.listByProject(a, 'closed')).toMatchObject([{ id: task.id }]);
    expect(await useCases.projects.deleteProjects([a, b])).toEqual([]);
  });
});
