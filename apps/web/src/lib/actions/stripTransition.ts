import { tick } from 'svelte';
import type { StripMove } from '../core/boardNav.ts';

/**
 * Runs `update` (a navigation) as the task view's strip move: the main column and the context
 * rail (`view-transition-name: shell-strip`) slide out one side while the next view slides in
 * from the other; the header stays and its lit dot glides (`shell-dot`). The styles are in
 * `styles/global.css`, keyed on `data-strip` on the root. Without view transitions, or under
 * `prefers-reduced-motion`, `update` just runs.
 */
export const stripTransition = (move: StripMove, update: () => void): void => {
  const root = document.documentElement;
  if (
    typeof document.startViewTransition !== 'function' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    update();
    return;
  }
  root.dataset['strip'] = move;
  const transition = document.startViewTransition(async () => {
    update();
    // The new page renders, then hands its header and rail to the shell.
    await tick();
    await tick();
  });
  void transition.finished.finally(() => {
    delete root.dataset['strip'];
  });
};
