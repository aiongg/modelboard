import type { AgentId, CanvasItem, ItemId, ProjectId } from '@modelboard/shared';
import { flushSync } from 'svelte';
import { releaseFocusOutsideActive } from '../lib/actions/keyboard.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { LayoutStore } from '../lib/state/layoutStore.svelte.ts';
import type { BoardItemActions } from './boardActions.ts';
import { itemPath } from './itemRoutes.ts';

/** The project page shows and its board, read on every call: both follow the route. */
export interface BoardScope {
  readonly projectId: ProjectId;
  readonly board: BoardStore;
}

/** How the project page brings a window into view. */
export const boardNavigation = (
  scope: BoardScope,
  layout: Pick<LayoutStore, 'compact'>,
  router: Pick<Router, 'navigate'>,
  itemActions: () => Pick<BoardItemActions, 'focusItem'>,
  /** Makes the window active. */
  activate: (id: ItemId) => void,
) => {
  /** Pans to the window, raises it and makes it active. False when it is not on the board. */
  function focusWindow(item: CanvasItem | undefined): boolean {
    if (!item || !itemActions().focusItem(item.id)) return false;
    activate(item.id);
    return true;
  }

  /** Opens the item's full-screen route. */
  function openItem(id: ItemId) {
    const item = scope.board.items.get(id);
    if (!item) return;
    router.navigate(itemPath(scope.projectId, item));
    // Mount inside this input event, so an editor that takes focus opens the mobile keyboard.
    flushSync();
  }

  /** Shows a window: full screen on small screens, else pans to it and makes it active. */
  function showItem(id: ItemId) {
    if (layout.compact) {
      openItem(id);
      return;
    }
    focusWindow(scope.board.items.get(id));
    // Keys typed next must not land in the window the user came from.
    flushSync();
    releaseFocusOutsideActive();
  }

  const agentItem = (agentId: AgentId) =>
    [...scope.board.items.values()].find((i) => i.kind === 'agent' && i.data.agentId === agentId);

  return { focusWindow, openItem, showItem, agentItem };
};

export type BoardNavigation = ReturnType<typeof boardNavigation>;
