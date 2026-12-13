import type { AgentId, ProjectId } from '@modelboard/shared';
import { agentPath, chatsPath, filesPath, noChatPath, projectPath, type Route } from './routes.ts';

/** Small screens' tabs, in the order the tab bar shows them. */
export const TABS = ['chats', 'chat', 'files', 'board'] as const;
export type Tab = (typeof TABS)[number];

/** The chat the Chat tab returns to. */
export interface LastChat {
  readonly projectId: ProjectId;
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
    case 'task':
    case 'chatView':
      return 'chat';
    case 'files':
      return 'files';
    case 'home':
    case 'closed':
    case 'project':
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

/** Where a tap on `tab` goes, with `projectId` the project shown now. */
export const tabPath = (
  tab: Tab,
  projectId: ProjectId | null,
  lastChat: LastChat | null,
): string => {
  switch (tab) {
    case 'chats':
      return chatsPath(projectId);
    case 'chat':
      return lastChat ? agentPath(lastChat.projectId, lastChat.agentId) : noChatPath(projectId);
    case 'files':
      return filesPath(projectId);
    case 'board':
      return projectId ? projectPath(projectId) : '/';
  }
};
