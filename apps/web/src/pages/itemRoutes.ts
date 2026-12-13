import type { CanvasItem, ItemId, ProjectId } from '@modelboard/shared';
import type { Router } from '../lib/routing/router.svelte.ts';
import {
  agentPath,
  chatsPath,
  diffPath,
  filePath,
  githubPath,
  notePath,
  projectPath,
  type Route,
} from '../lib/routing/routes.ts';

/** A route to one board item: full screen on small screens, focused on large ones. */
export type ItemRoute = Extract<
  Route,
  { readonly kind: 'agent' | 'note' | 'github' | 'file' | 'diff' }
>;

export const itemPath = (projectId: ProjectId, item: CanvasItem): string => {
  switch (item.kind) {
    case 'agent':
      return agentPath(projectId, item.data.agentId);
    case 'note':
      return notePath(projectId, item.id);
    case 'github':
      return githubPath(projectId, item.id);
    case 'file':
      return filePath(projectId, item.id);
    case 'diff':
      return diffPath(projectId, item.id);
  }
};

/** The item a route points at, if the board has it. */
export const routedItem = (
  items: ReadonlyMap<ItemId, CanvasItem>,
  route: ItemRoute,
): CanvasItem | undefined => {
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
export const backToBoard = (router: Router, projectId: ProjectId): void => {
  if (router.from === projectPath(projectId)) router.back();
  else router.navigate(projectPath(projectId), { replace: true });
};

/**
 * From a chat on the Chat tab: back to the page it was opened from (Chats, the board, another
 * item), or to Chats after a deep link.
 */
export const backFromChat = (router: Router, projectId: ProjectId): void => {
  if (router.from !== null) router.back();
  else router.navigate(chatsPath(projectId), { replace: true });
};
