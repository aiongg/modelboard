import type { BoardSlotRef } from '@modelboard/shared';
import { navKey } from '../lib/state/tasksStore.svelte.ts';

/** How long a row pinned from the side nav stays highlighted where it landed. */
export const LANDED_MS = 1200;

/** Rows just pinned from the side nav, or put back by Undo, by `navKey`: the nav highlights them. */
export class JustPinned {
  /** The highlighted rows' `navKey`s. */
  ids = $state.raw<ReadonlySet<string>>(new Set());

  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();

  /** Highlights `refs` for `LANDED_MS`, from now. */
  readonly mark = (refs: readonly BoardSlotRef[]): void => {
    if (refs.length === 0) return;
    const ids = new Set(this.ids);
    for (const ref of refs) {
      const id = navKey(ref.kind, ref.id);
      ids.add(id);
      clearTimeout(this.#timers.get(id));
      this.#timers.set(
        id,
        setTimeout(() => {
          this.#timers.delete(id);
          const rest = new Set(this.ids);
          rest.delete(id);
          this.ids = rest;
        }, LANDED_MS),
      );
    }
    this.ids = ids;
  };
}
