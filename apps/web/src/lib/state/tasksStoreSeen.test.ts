import { newProjectId, newTaskId, type Task, type Timestamp } from '@modelboard/shared';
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
