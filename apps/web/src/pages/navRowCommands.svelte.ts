import type { BoardSlotRef } from '@modelboard/shared';
import type { NavItemView, NavRowActions, NavRowMenuView } from '../components/types.ts';
import type { DragPoint } from '../lib/actions/boardDrag.ts';
import { navRowAt } from '../lib/actions/navRow.ts';
import type { BoardSlotsStore } from '../lib/state/boardSlotsStore.svelte.ts';
import type { TasksStore } from '../lib/state/tasksStore.svelte.ts';

/** The menu's offset from the row it opens under. */
const UNDER_ROW = { x: 24, y: 6 };

/** A task's key (`MB-40.2`), or a chat's title. */
const labelOf = (item: NavItemView): string =>
  item.path === null ? item.title : `${item.projectKey}-${item.path}`;

export interface NavRowCommandsOptions {
  /** A chat was closed from its row, e.g. to leave it if it is on screen. */
  readonly onChatClosed?: (item: NavItemView) => void;
  /** Rows pinned, or put back by Undo, to highlight where they land. */
  readonly onPinned?: (refs: readonly BoardSlotRef[]) => void;
}

/**
 * The side nav rows' actions, for both shells: pin or unpin, Done (Close for a chat), Drop,
 * each with a notice and Undo, and the row menu that offers them.
 */
export class NavRowCommands implements NavRowActions {
  readonly #tasks: TasksStore;
  readonly #slots: BoardSlotsStore;
  readonly #options: NavRowCommandsOptions;

  /** The open row menu; null when none. */
  menu = $state.raw<NavRowMenuView | null>(null);

  constructor(tasks: TasksStore, slots: BoardSlotsStore, options: NavRowCommandsOptions = {}) {
    this.#tasks = tasks;
    this.#slots = slots;
    this.#options = options;
  }

  readonly pin = (item: NavItemView): void => {
    const { ref } = item;
    if (this.#slots.isPinned(ref)) {
      // Undo puts it back with its pin time, so an idle pin stays idle.
      const removed = this.#slots.removeMany([ref]);
      this.#tasks.notify(`Unpinned ${labelOf(item)}`, 'Undo', () => {
        this.#slots.restore(removed);
        this.#options.onPinned?.(removed.map((s) => s.ref));
      });
    } else if (this.#slots.pin(ref)) {
      this.#options.onPinned?.([ref]);
      this.#tasks.notify(`Pinned ${labelOf(item)}`, 'Undo', () => {
        this.#slots.remove(ref);
      });
    }
  };

  readonly close = (item: NavItemView): void => {
    const { ref } = item;
    if (ref.kind === 'task') {
      this.#tasks.finish(ref.id, 'done', labelOf(item));
      return;
    }
    const agent = this.#tasks.agent(ref.id);
    const slot = this.#slots.slotOf(ref);
    this.#tasks.closeChat(ref.id);
    this.#options.onChatClosed?.(item);
    if (agent) {
      this.#tasks.notify('Closed chat', 'Undo', () => {
        this.#tasks.reopenChat(agent, slot);
      });
    }
  };

  readonly drop = (item: NavItemView): void => {
    if (item.ref.kind === 'task') this.#tasks.finish(item.ref.id, 'dropped', labelOf(item));
  };

  readonly openMenu = (item: NavItemView, row: HTMLElement, at: DragPoint | null): void => {
    const rect = row.getBoundingClientRect();
    this.menu = at
      ? { item, row, x: at.x, y: at.y, rowTop: at.y }
      : { item, row, x: rect.left + UNDER_ROW.x, y: rect.bottom + UNDER_ROW.y, rowTop: rect.top };
  };

  readonly closeMenu = (): void => {
    this.menu = null;
  };

  /** A finger held on `item`'s row: its menu, closed again when the finger moves on to drag. */
  readonly hold = (item: NavItemView, point: DragPoint): (() => void) => {
    const row = navRowAt(point);
    if (row) this.openMenu(item, row, null);
    return this.closeMenu;
  };
}
