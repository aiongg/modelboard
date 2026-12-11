import type { BoardItem, ItemId, WorkspaceId } from '@modelboard/shared';
import type { Router } from '../lib/routing/router.svelte.ts';
import {
  agentPath,
  chatsPath,
  diffPath,
  filePath,
  githubPath,
  notePath,
  workspacePath,
  type Route,
} from '../lib/routing/routes.ts';

/** A route to one board item: full screen on small screens, focused on large ones. */
export type ItemRoute = Extract<
  Route,
  { readonly kind: 'agent' | 'note' | 'github' | 'file' | 'diff' }
>;

export const itemPath = (workspaceId: WorkspaceId, item: BoardItem): string => {
  switch (item.kind) {
    case 'agent':
      return agentPath(workspaceId, item.data.agentId);
    case 'note':
      return notePath(workspaceId, item.id);
    case 'github':
      return githubPath(workspaceId, item.id);
    case 'file':
      return filePath(workspaceId, item.id);
    case 'diff':
      return diffPath(workspaceId, item.id);
  }
};

/** The item a route points at, if the board has it. */
export const routedItem = (
  items: ReadonlyMap<ItemId, BoardItem>,
  route: ItemRoute,
): BoardItem | undefined => {
  switch (route.kind) {
    case 'agent':
      return [...items.values()].find(
        (i) => i.kind === 'agent' && i.data.agentId === route.agentId,
      );
    case 'note':
    case 'github':
    case 'file':
    case 'diff':
      return items.get(route.itemId);
  }
};

/** From a full-screen item: the browser's back when we came from the board, so history stays tidy. */
export const backToBoard = (router: Router, workspaceId: WorkspaceId): void => {
  if (router.from === workspacePath(workspaceId)) router.back();
  else router.navigate(workspacePath(workspaceId), { replace: true });
};

/**
 * From a chat on the Chat tab: back to the page it was opened from (Chats, the board, another
 * item), or to Chats after a deep link.
 */
export const backFromChat = (router: Router, workspaceId: WorkspaceId): void => {
  if (router.from !== null) router.back();
  else router.navigate(chatsPath(workspaceId), { replace: true });
};
