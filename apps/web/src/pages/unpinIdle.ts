import type { BoardSlotRef } from '@modelboard/shared';
import type { NavItemView } from '../components/types.ts';
import type { BoardSlotsStore } from '../lib/state/boardSlotsStore.svelte.ts';
import type { TasksStore } from '../lib/state/tasksStore.svelte.ts';

/** "Unpin all" of the idle pins: one write, and a notice whose Undo puts them back as they were. */
export const unpinIdle = (
  slots: BoardSlotsStore,
  tasks: TasksStore,
  idle: readonly NavItemView[],
  /** Highlights the pins Undo puts back. */
  onPinned: (refs: readonly BoardSlotRef[]) => void = () => undefined,
): void => {
  const removed = slots.removeMany(idle.map((item) => item.ref));
  if (removed.length === 0) return;
  const what = removed.length === 1 ? '1 idle pin' : `${String(removed.length)} idle pins`;
  tasks.notify(`Unpinned ${what}`, 'Undo', () => {
    slots.restore(removed);
    onPinned(removed.map((s) => s.ref));
  });
};
