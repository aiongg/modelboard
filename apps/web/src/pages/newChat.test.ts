import { newProjectId } from '@modelboard/shared';
import { expect, it } from 'vitest';
import type { TaskWrite } from '../lib/core/taskWrites.ts';
import { TasksStore } from '../lib/state/tasksStore.svelte.ts';
import { saveTodo } from './newChat.ts';

it('saves a draft as a top-level to-do with the text as its brief and starts no session', () => {
  const pushed: TaskWrite[] = [];
  const tasks = new TasksStore({
    writes: { pending: [], push: (w: TaskWrite) => pushed.push(w) },
    machineOf: () => null,
    opened: { loadAll: () => [], save: () => undefined, remove: () => undefined },
  } as never);
  const folder = newProjectId();
  const placed: unknown[] = [];
  const deps = {
    projects: { folderFor: () => folder, machineOf: () => null },
    tasks,
    slots: { place: (ref: unknown, index: number) => placed.push([ref, index]) },
  } as never;
  const text = '\nFix the login timeout\n\nIt logs out after a minute on phones.';

  const id = saveTodo(deps, newProjectId(), text, 3);

  expect(pushed).toEqual([
    {
      kind: 'create',
      projectId: folder,
      input: {
        id,
        title: 'Fix the login timeout',
        brief: text,
        briefItemId: expect.any(String),
      },
      at: expect.any(String),
    },
  ]);
  expect(placed).toEqual([[{ kind: 'task', id, machine: null }, 3]]);
});
