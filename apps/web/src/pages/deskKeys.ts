import {
  focusActiveField,
  isActivatable,
  isEditableTarget,
  isOverlayOpen,
  leaveField,
} from '../lib/actions/keyboard.ts';
import { quoteSelection } from '../lib/actions/quoteSelection.ts';
import { matchShortcut, type Bindings } from '../lib/core/shortcuts.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import { boardPath, isOverlayRoute } from '../lib/routing/routes.ts';

export interface DeskKeyDeps {
  readonly router: Router;
  readonly bindings: Bindings;
  readonly mac: boolean;
  /** Mod+K and `/`: the side nav's search. */
  readonly focusSearch: () => void;
}

/**
 * The large-screen shell's window `keydown` listener: search, Escape (out of a field, else
 * from a task or chat back to the board), Enter (into the main text field) and Q (quotes the
 * selected text). Board and task
 * view shortcuts belong to their pages.
 */
export const deskKeydown = (deps: DeskKeyDeps): ((event: KeyboardEvent) => void) => {
  const { router, bindings, mac } = deps;
  return (event: KeyboardEvent) => {
    if (event.defaultPrevented || isOverlayRoute(router.route)) return;
    const typing = isEditableTarget(event.target);
    const id = matchShortcut(event, { typing, mac }, bindings);
    // Looking for an overlay searches the whole page, so only a shortcut pays for it.
    if (id === null || isOverlayOpen()) return;
    let handled = false;
    switch (id) {
      case 'omniSearch':
      case 'omniSearchSlash':
        deps.focusSearch();
        handled = true;
        break;
      case 'focusField':
        handled = !isActivatable(event.target) && focusActiveField();
        break;
      case 'escape':
        if (event.target instanceof HTMLElement && isEditableTarget(event.target)) {
          leaveField(event.target);
          handled = true;
        } else if (router.route.kind === 'task' || router.route.kind === 'chatView') {
          router.navigate(boardPath());
          handled = true;
        }
        break;
      case 'quote':
        handled = quoteSelection();
        break;
      default:
        break;
    }
    if (handled) event.preventDefault();
  };
};
