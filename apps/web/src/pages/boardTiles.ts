import { chatActivityAt, type BoardSlot } from '@modelboard/shared';
import type { BoardTileSlot, NavItemView, TaskTileView } from '../components/types.ts';
import { STALL_REASON_LABEL, startedAsChat, tileText } from '../lib/core/boardGrid.ts';
import { formatElapsed } from '../lib/core/usage.ts';
import { navKey, type TasksStore } from '../lib/state/tasksStore.svelte.ts';

/** What a board tile shows for a side-nav row, over the tasks store. */
export const tileOf = (row: NavItemView, tasks: TasksStore, now: number): TaskTileView => {
  if (row.ref.kind === 'chat') {
    const agent = tasks.agent(row.ref.id);
    return {
      ...row,
      starred: false,
      body: '',
      subtasks: 0,
      stall: null,
      startedAsChat: false,
      age: agent ? formatElapsed(now - Date.parse(chatActivityAt(agent))) : null,
    };
  }
  const id = row.ref.id;
  const task = tasks.task(id);
  // The task's own: the row's also stands for its sub-tasks' prompts.
  const status = task ? tasks.status(task) : row.status;
  const body =
    status === 'todo' ? (tasks.brief(id)?.text ?? '') : task ? tasks.statusText(task) : '';
  return {
    ...row,
    starred: task?.starred ?? false,
    body: tileText(body),
    subtasks: tasks.openChildren(id),
    stall: status === 'stalled' && task?.stall ? STALL_REASON_LABEL[task.stall.reason] : null,
    startedAsChat: task ? startedAsChat(task.createdAt, tasks.sessionsOf(id)) : false,
    age: null,
  };
};

/**
 * The filled slots as tiles. A task known to be closed drops off (its slot is gone on the
 * server too); anything else not listed here shows as not loaded.
 */
export const boardTileSlots = (
  slots: readonly BoardSlot[],
  rows: ReadonlyMap<string, NavItemView>,
  tasks: TasksStore,
  now: number,
): BoardTileSlot[] =>
  slots.flatMap((slot) => {
    const id = navKey(slot.ref.kind, slot.ref.id);
    const row = rows.get(id);
    if (!row && slot.ref.kind === 'task') {
      const task = tasks.task(slot.ref.id);
      if (task && task.lifecycle !== 'open') return [];
    }
    return [{ id, index: slot.index, ref: slot.ref, tile: row ? tileOf(row, tasks, now) : null }];
  });
