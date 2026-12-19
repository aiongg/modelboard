import type { BoardSlotRef } from '@modelboard/shared';
import { SvelteSet } from 'svelte/reactivity';
import { navKey } from '../lib/state/tasksStore.svelte.ts';

/** How long a row pinned from the side nav stays highlighted where it landed. */
export const LANDED_MS = 1200;

/** Rows just pinned from the side nav, or put back by Undo, by `navKey`: the nav highlights them. */
export class JustPinned {
  /** The highlighted rows' `navKey`s. */
  readonly ids = new SvelteSet<string>();

  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- timer bookkeeping, not state
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();

  /** Highlights `refs` for `LANDED_MS`, from now. */
  readonly mark = (refs: readonly BoardSlotRef[]): void => {
    for (const ref of refs) {
      const id = navKey(ref.kind, ref.id);
      this.ids.add(id);
      clearTimeout(this.#timers.get(id));
      this.#timers.set(
        id,
        setTimeout(() => {
          this.#timers.delete(id);
          this.ids.delete(id);
        }, LANDED_MS),
      );
    }
  };
}
