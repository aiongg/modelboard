import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newProjectId, newTaskId, taskKey } from '@modelboard/shared';
import type { MachineId, ProjectId, Task, TaskId } from '@modelboard/shared';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openTestDatabase } from './database.ts';
import type { TestDatabase } from './database.ts';
import { testUseCases } from './use-cases.ts';
import type { TestUseCases } from './use-cases.ts';

let db: TestDatabase;
let t: TestUseCases;

beforeEach(async () => {
  db = await openTestDatabase();
  t = testUseCases(db);
});

afterEach(async () => {
  t.cleanup();
  await db.close();
});

const m2 = 'm2' as MachineId;

const setRemote = (path: string, remote: string): void => {
  writeFileSync(join(path, '.git', 'config'), `[remote "origin"]\n\turl = ${remote}\n`);
};

/** A folder of `machine` (null: this computer), its project keyed `key`. */
const open = async (
  name: string,
  key: string,
  machine: MachineId | null,
  remote?: string,
): Promise<{ id: ProjectId; path: string }> => {
  const path = join(t.home, name);
  mkdirSync(join(path, '.git'), { recursive: true });
  if (remote) setRemote(path, remote);
  const { project } = await t.useCases.projects.openProject({ id: newProjectId(), path }, machine);
  await t.useCases.projects.updateProject(project.id, { key });
  return { id: project.id, path };
};

const create = async (project: ProjectId, title: string, parentId?: TaskId): Promise<Task> =>
  (await t.useCases.tasks.createTask(project, { id: newTaskId(), title, parentId }, 'owner')).task;

const keyOf = async (id: TaskId): Promise<string> => {
  const task = await t.deps.repos.tasks.findById(id);
  if (!task) throw new Error('no task');
  const project = await t.deps.repos.projects.findById(task.projectId);
  return taskKey(project?.taskKey ?? '?', task);
};

it('a machine folder of a hub repo joins its numbering when opened', async () => {
  const hub = await open('libs', 'CL', null, 'https://github.com/org/libs.git');
  await create(hub.id, 'Hub task');
  const there = await open('libs-m2', 'CF', m2, 'git@github.com:org/libs.git');

  const project = await t.deps.repos.projects.findById(there.id);
  expect(project).toMatchObject({ numberingProjectId: hub.id, taskKey: 'CL' });
  expect(await keyOf((await create(there.id, 'Machine task')).id)).toBe('CL-2');
});

it('renumbers a machine folder’s tasks once its remote matches, keeping the old keys', async () => {
  const hub = await open('libs', 'CL', null, 'https://github.com/org/libs.git');
  await create(hub.id, 'Hub task');
  const there = await open('libs-m2', 'CF', m2);
  const top = await create(there.id, 'Build coordination');
  const sub = await create(there.id, 'Sub-task', top.id);
  expect([await keyOf(top.id), await keyOf(sub.id)]).toEqual(['CF-1', 'CF-1.1']);

  setRemote(there.path, 'https://github.com/org/libs');
  await t.useCases.projects.refreshRemotes(m2);

  expect([await keyOf(top.id), await keyOf(sub.id)]).toEqual(['CL-2', 'CL-2.1']);
  expect((await t.useCases.tasks.resolveRef('CF-1')).id).toBe(top.id);
  expect((await t.useCases.tasks.resolveRef('CF-1.1')).id).toBe(sub.id);
  expect((await t.useCases.tasks.resolveRef('CL-2.1')).id).toBe(sub.id);
  expect((await t.useCases.search.search('CF-1'))[0]).toMatchObject({ kind: 'task', id: top.id });
  // New tasks continue the hub's numbering; a second run changes nothing.
  expect(await keyOf((await create(hub.id, 'Next')).id)).toBe('CL-3');
  await t.useCases.projects.joinNumberings();
  expect([await keyOf(top.id), await keyOf(sub.id)]).toEqual(['CL-2', 'CL-2.1']);
});

it('leaves a machine folder with its own numbering when no remote matches', async () => {
  await open('libs', 'CL', null, 'https://github.com/org/libs.git');
  const there = await open('other', 'OT', m2, 'https://github.com/org/other.git');
  await t.useCases.projects.joinNumberings();
  expect(await t.deps.repos.projects.findById(there.id)).toMatchObject({
    numberingProjectId: null,
    taskKey: 'OT',
  });
});
