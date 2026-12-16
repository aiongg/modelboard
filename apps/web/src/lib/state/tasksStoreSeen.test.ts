import {
  newProjectId,
  newTaskId,
  type Task,
  type TaskCatchup,
  type TaskId,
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

it('closes at once on Done and Undo reopens the task and the sub-tasks that closed with it', () => {
  const pushed: TaskWrite[] = [];
  const store = new TasksStore({
    writes: { pending: [], push: (w: TaskWrite) => pushed.push(w) },
    opened: { loadAll: () => [], save: () => undefined, remove: () => undefined },
  } as never);
  const projectId = newProjectId();
  const [parent, child, grandchild] = [newTaskId(), newTaskId(), newTaskId()];
  const open = (id: TaskId, parentId: TaskId | null) => {
    store.applyTask({ id, projectId, parentId, lifecycle: 'open' } as unknown as Task);
  };
  open(parent, null);
  open(child, parent);
  open(grandchild, child);

  store.finish(parent, 'done', 'MB-1');

  expect(pushed).toHaveLength(1);
  expect(pushed[0]).toMatchObject({
    kind: 'close',
    taskId: parent,
    input: { outcome: 'done', summary: '', evidence: [] },
  });
  expect(store.notice?.text).toBe('Closed MB-1');

  store.undoNotice();

  expect(pushed.slice(1).map((w) => [w.kind, 'taskId' in w ? w.taskId : null])).toEqual([
    ['reopen', parent],
    ['reopen', child],
    ['reopen', grandchild],
  ]);
  expect(store.notice).toBeNull();
});

it('shows a refused close as a notice that stays', () => {
  const store = new TasksStore({
    writes: { pending: [], push: () => undefined },
    opened: { loadAll: () => [], save: () => undefined, remove: () => undefined },
  } as never);
  const id = newTaskId();
  store.finish(id, 'dropped', 'MB-2');
  expect(store.notice?.text).toBe('Dropped MB-2');

  store.closeRefused(id, new Error('Task has open work'));

  expect(store.notice).toMatchObject({ error: true, undo: null });
  expect(store.notice?.text).toBe("Couldn't close MB-2: Task has open work");
});
