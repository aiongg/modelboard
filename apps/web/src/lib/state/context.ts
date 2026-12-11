import { createContext } from 'svelte';
import type { AuthStore } from './authStore.svelte.ts';
import type { BoardStore } from './boardStore.svelte.ts';
import type { ViewportStore } from './viewportStore.svelte.ts';

/**
 * Stores reach components only through context, set once by the composition root (App.svelte)
 * and read only by pages. Lower component levels receive plain props.
 */
export const [getAuthStore, setAuthStore] = createContext<AuthStore>();
export const [getBoardStore, setBoardStore] = createContext<BoardStore>();
export const [getViewportStore, setViewportStore] = createContext<ViewportStore>();
