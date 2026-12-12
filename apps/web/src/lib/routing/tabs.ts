import type { AgentId, WorkspaceId } from '@modelboard/shared';
import {
  agentPath,
  chatsPath,
  filesPath,
  noChatPath,
  workspacePath,
  type Route,
} from './routes.ts';

/** Small screens' tabs, in the order the tab bar shows them. */
export const TABS = ['chats', 'chat', 'files', 'board'] as const;
export type Tab = (typeof TABS)[number];

/** The chat the Chat tab returns to. */
export interface LastChat {
  readonly workspaceId: WorkspaceId;
  readonly agentId: AgentId;
}

/**
 * The tab a route belongs to on small screens. Items opened from the board and settings belong
 * to the board; they cover the tab bar while they show.
 */
export const routeTab = (route: Route): Tab => {
  switch (route.kind) {
    case 'chats':
      return 'chats';
    case 'chat':
    case 'agent':
      return 'chat';
    case 'files':
      return 'files';
    case 'home':
    case 'workspace':
    case 'note':
    case 'github':
    case 'file':
    case 'diff':
    case 'settings':
    case 'history':
    case 'historyReader':
    case 'usage':
    case 'not_found':
      return 'board';
  }
};

/** Where a tap on `tab` goes, with `workspaceId` the workspace shown now. */
export const tabPath = (
  tab: Tab,
  workspaceId: WorkspaceId | null,
  lastChat: LastChat | null,
): string => {
  switch (tab) {
    case 'chats':
      return chatsPath(workspaceId);
    case 'chat':
      return lastChat ? agentPath(lastChat.workspaceId, lastChat.agentId) : noChatPath(workspaceId);
    case 'files':
      return filesPath(workspaceId);
    case 'board':
      return workspaceId ? workspacePath(workspaceId) : '/';
  }
};
