import {
  newProjectId,
  newTaskId,
  type Task,
  type TaskCatchup,
  type Timestamp,
} from '@modelboard/shared';
import { afterEach, expect, it, vi } from 'vitest';
import type { TaskWrite } from '../core/taskWrites.ts';
import { TasksStore } from './tasksStore.svelte.ts';

afterEach(() => {
  vi.useRealTimers();
});

it('stamps seen no earlier than the last turn, so a slow device clock cannot leave it unread', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-13T10:00:00.000Z'));
  const pushed: TaskWrite[] = [];
  const store = new TasksStore({
    writes: { pending: [], push: (w: TaskWrite) => pushed.push(w) },
    machineOf: () => null,
    opened: { loadAll: () => [], save: () => undefined, remove: () => undefined },
  } as never);
  const id = newTaskId();
  const turnAt = '2026-12-13T10:05:00.000Z' as Timestamp;
  const task = {
    id,
    projectId: newProjectId(),
    lifecycle: 'open',
    lastTurn: { at: turnAt },
    seenAt: null,
  } as unknown as Task;
  store.applyTask(task);

  store.markSeen(id);

  expect(pushed).toHaveLength(1);
  expect(pushed[0]).toMatchObject({ kind: 'seen', taskId: id });
  expect((pushed[0] as { at: Timestamp }).at >= turnAt).toBe(true);
});

it("replaces the open task view's catch-up when a task.catchup event arrives", async () => {
  const id = newTaskId();
  const task = {
    id,
    projectId: newProjectId(),
    lifecycle: 'open',
    updatedAt: '2026-12-13T10:00:00.000Z',
  };
  const catchup = (text: string) => ({ taskId: id, text }) as unknown as TaskCatchup;
  const child = newTaskId();
  const detail = {
    task,
    catchup: catchup('old'),
    catchupHeads: [{ taskId: child, text: 'Child: waiting on CI' }],
    cards: [],
    journal: [],
    sessions: [],
  };
  const store = new TasksStore({
    gateway: { getTask: () => Promise.resolve(detail) },
    cards: { pendingOps: () => [] },
    writes: { pending: [] },
    machineOf: () => null,
    opened: { loadAll: () => [], save: () => undefined, remove: () => undefined },
  } as never);

  store.applyCatchup(catchup('ignored'));
  expect(store.detail(id)).toBeUndefined();

  await store.loadDetail(id);
  store.applyCatchup(catchup('## Decide: ship it?\n\nmore'));
  expect(store.detail(id)?.catchup?.text).toBe('## Decide: ship it?\n\nmore');
  // The status text is the catch-up's first line, else the state paragraph.
  expect(store.statusText({ id, state: 'Reported' })).toBe('Decide: ship it?');
  expect(store.statusText({ id: child, state: '' })).toBe('Child: waiting on CI');
  expect(store.statusText({ id: newTaskId(), state: 'Old state' })).toBe('Old state');
});
