import {
  BOARD_SLOTS_MAX,
  placeOnBoard,
  sameSlotRef,
  type BoardSlot,
  type BoardSlotRef,
} from '@modelboard/shared';
import { nowTimestamp } from '../core/clock.ts';
import { firstEmptySlot, withSlotWrites } from '../core/taskWrites.ts';
import { errorMessage } from '../ports/errors.ts';
import type { BoardSlotGateway } from '../ports/taskGateway.ts';
import type { PendingWrites } from './pendingWrites.svelte.ts';

/**
 * The owner's board: which task or chat fills each slot. Places and removes show at once and
 * are sent until the server has them.
 */
export class BoardSlotsStore {
  readonly #gateway: BoardSlotGateway;
  readonly #writes: PendingWrites;
  /** The server's slots, as last listed or streamed. */
  #server = $state.raw<readonly BoardSlot[]>([]);
  loaded = $state(false);
  error = $state<string | null>(null);

  /** Filled slots by index, the owner's pending places and removes applied. */
  readonly slots = $derived.by(() => withSlotWrites(this.#server, this.#writes.pending));

  constructor(gateway: BoardSlotGateway, writes: PendingWrites) {
    this.#gateway = gateway;
    this.#writes = writes;
  }

  async load(): Promise<void> {
    try {
      this.#server = await this.#gateway.list();
      this.loaded = true;
      this.error = null;
    } catch (error) {
      this.error = errorMessage(error);
    }
  }

  /** The whole board from an event or a write's answer. */
  replace(slots: readonly BoardSlot[]): void {
    this.#server = slots;
    this.loaded = true;
  }

  slotOf(ref: BoardSlotRef): number | null {
    return this.slots.find((s) => sameSlotRef(s.ref, ref))?.index ?? null;
  }

  isPinned(ref: BoardSlotRef): boolean {
    return this.slotOf(ref) !== null;
  }

  /** When `ref` was last pinned or moved; null when not pinned or not known. */
  pinnedAtOf(ref: BoardSlotRef): string | null {
    return this.slots.find((s) => sameSlotRef(s.ref, ref))?.pinnedAt ?? null;
  }

  /**
   * Puts `ref` at `index` (see shared `placeOnBoard`); false, changing nothing, when the board
   * is full.
   */
  place(ref: BoardSlotRef, index: number): boolean {
    if (index < 0 || index >= BOARD_SLOTS_MAX || !placeOnBoard(this.slots, ref, index))
      return false;
    this.#writes.push({ kind: 'place', ref, index, at: nowTimestamp() });
    return true;
  }

  /** Puts `ref` in the first empty slot. */
  pin(ref: BoardSlotRef): boolean {
    return this.place(ref, firstEmptySlot(this.slots));
  }

  remove(ref: BoardSlotRef): void {
    this.#writes.push({ kind: 'remove', ref });
  }

  /** Unpins all of `refs` in one write; returns their slots as they were, for `restore`. */
  removeMany(refs: readonly BoardSlotRef[]): BoardSlot[] {
    const removed = this.slots.filter((s) => refs.some((r) => sameSlotRef(s.ref, r)));
    if (removed.length > 0)
      this.#writes.push({ kind: 'removeMany', refs: removed.map((s) => s.ref) });
    return removed;
  }

  /** Puts `slots` back where they were, with their times. */
  restore(slots: readonly BoardSlot[]): void {
    if (slots.length > 0) this.#writes.push({ kind: 'restore', slots });
  }
}
