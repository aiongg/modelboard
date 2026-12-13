import type { CanvasItem, ProjectId } from '@modelboard/shared';
import type { Router } from '../lib/routing/router.svelte.ts';
import {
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
