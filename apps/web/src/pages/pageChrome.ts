import type { Snippet } from 'svelte';

/**
 * What a page of the large-screen shell puts around its main column: the header line across
 * main and rail, and the context rail. Pages hand theirs to the shell while mounted.
 */
export interface PageChrome {
  readonly header?: Snippet | undefined;
  readonly rail?: Snippet | undefined;
}

export type SetPageChrome = (chrome: PageChrome) => void;
