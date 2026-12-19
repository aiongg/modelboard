import { getContext, setContext } from 'svelte';
import type { NavRowActions } from '../types.ts';

const KEY = Symbol('nav-row-actions');

/**
 * Gives every `NavItemRow` inside the calling component (the side nav) its swipes, menu, hover
 * buttons and keys. Rows elsewhere, such as the Pinned list in a task's header, only open.
 */
export const setNavRowActions = (actions: () => NavRowActions | undefined): void => {
  setContext(KEY, actions);
};

export const getNavRowActions = (): (() => NavRowActions | undefined) =>
  getContext<(() => NavRowActions | undefined) | undefined>(KEY) ?? (() => undefined);
