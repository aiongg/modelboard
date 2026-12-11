import { MediaQuery } from 'svelte/reactivity';

/** Narrow screens, and touch-first screens up to tablet width. */
export const COMPACT_MEDIA_QUERY =
  '(max-width: 767.98px), (pointer: coarse) and (max-width: 1023.98px)';

/** Which layout the screen gets; components receive the answer as a prop. */
export class LayoutStore {
  readonly #compact = new MediaQuery(COMPACT_MEDIA_QUERY, false);

  get compact(): boolean {
    return this.#compact.current;
  }
}
