import type { Snippet } from 'svelte';

/**
 * What a page puts around its main column: the header line across main and rail, the context
 * rail, and what covers both under the header while it shows (a mockup opened large). Pages
 * hand theirs to the shell while mounted.
 */
export interface PageChrome {
  readonly header?: Snippet | undefined;
  readonly rail?: Snippet | undefined;
  readonly cover?: Snippet | undefined;
}

export type SetPageChrome = (chrome: PageChrome) => void;
