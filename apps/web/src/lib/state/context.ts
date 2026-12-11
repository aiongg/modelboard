import { createContext } from 'svelte';
import type { BoardStore } from './boardStore.svelte.ts';
import type { ViewportStore } from './viewportStore.svelte.ts';

/**
 * Stores reach components only through context, set once by the composition root (App.svelte)
 * and read only by pages. Lower component levels receive plain props.
 */
export const [getBoardStore, setBoardStore] = createContext<BoardStore>();
export const [getViewportStore, setViewportStore] = createContext<ViewportStore>();
