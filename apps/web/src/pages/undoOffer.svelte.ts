import type { UndoTop } from '../lib/state/boardStore.svelte.ts';
import { undoMessage } from './undoMessages.ts';

const UNDO_MS = 8000;

export interface UndoChip {
  readonly id: number;
  readonly message: string;
}

/** An Undo chip for a few seconds after a step is recorded, while that step is the last one. */
export class UndoOffer {
  #offered = $state<UndoChip | null>(null);
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** The newest undo step seen; null until the first look. */
  #seen: number | null = null;

  /** The chip to show while `top` is the board's last step. */
  chip(top: UndoTop | null): UndoChip | null {
    return top?.id === this.#offered?.id ? this.#offered : null;
  }

  /** Offers `top` when it is newer than every step seen before; the first look only records. */
  see(top: UndoTop | null, compact: boolean): void {
    const seen = this.#seen;
    this.#seen = Math.max(seen ?? 0, top?.id ?? 0);
    if (top === null || seen === null || top.id <= seen) return;
    const message = undoMessage(top, compact);
    if (message === null) return;
    clearTimeout(this.#timer);
    this.#offered = { id: top.id, message };
    this.#timer = setTimeout(() => {
      this.dismiss();
    }, UNDO_MS);
  }

  dismiss(): void {
    clearTimeout(this.#timer);
    this.#offered = null;
  }

  dispose(): void {
    clearTimeout(this.#timer);
  }
}
