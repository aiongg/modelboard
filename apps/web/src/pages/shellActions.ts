import { centredRect, type AgentId, type ProjectId } from '@modelboard/shared';
import type { ProjectChatView } from '../components/types.ts';
import { tabAfterClose } from '../lib/core/tabs.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import {
  agentPath,
  historyPath,
  settingsPath,
  usagePath,
  projectPath,
  type SettingsSection,
} from '../lib/routing/routes.ts';
import { TABS, tabPath } from '../lib/routing/tabs.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { DevicePrefsStore } from '../lib/state/devicePrefsStore.svelte.ts';
import type { HistoryStore } from '../lib/state/historyStore.svelte.ts';
import type { ViewportStore } from '../lib/state/viewportStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';

export interface ShellActionDeps {
  readonly router: Router;
  readonly projects: ProjectsStore;
  readonly devicePrefs: DevicePrefsStore;
  readonly camera: ViewportStore;
  readonly history: HistoryStore;
  /** The shown project's board. */
  readonly board: () => BoardStore | null;
  /** After a pick in the navigation drawer. */
  readonly leaveNav: () => void;
}

/** Where the shell's navigation goes: projects, chats, tabs and the overlay routes. */
export const shellActions = ({
  router,
  projects,
  devicePrefs,
  camera,
  history,
  board: shownBoard,
  leaveNav,
}: ShellActionDeps) => {
  const selectProject = (id: string): void => {
    router.navigate(projectPath(id as ProjectId));
  };

  /**
   * Goes to the chat: large screens pan to its window, small ones open it. A closed chat's
   * window comes back in view first.
   */
  const openChat = (id: string): void => {
    const board = shownBoard();
    if (!board) return;
    leaveNav();
    const agentId = id as AgentId;
    board.reopenAgent(agentId, centredRect(camera.worldCentre, board.newWindowSize('agent')));
    router.navigate(agentPath(board.projectId, agentId));
  };

  return {
    selectProject,
    openChat,

    /** Goes to a chat of any project, in its own project. */
    openProjectChat: (chat: ProjectChatView): void => {
      if (chat.projectId === shownBoard()?.projectId) {
        openChat(chat.id);
        return;
      }
      leaveNav();
      router.navigate(agentPath(chat.projectId as ProjectId, chat.id as AgentId));
    },

    /** From the navigation: goes to the project's board. */
    pickProject: (id: string): void => {
      leaveNav();
      selectProject(id);
    },

    selectTab: (id: string): void => {
      const target = TABS.find((t) => t === id);
      if (!target) return;
      router.navigate(tabPath(target, projects.activeId, devicePrefs.lastChat));
    },

    closeTab: (id: string): void => {
      const closing = id as ProjectId;
      const wasActive = closing === projects.activeId;
      if (devicePrefs.lastChat?.projectId === closing) devicePrefs.setLastChat(null);
      const next = tabAfterClose(projects.tabs, closing);
      projects.close(closing);
      if (wasActive) router.navigate(next ? projectPath(next) : '/');
    },

    openSettings: (section: SettingsSection | null = null): void => {
      leaveNav();
      router.navigate(settingsPath(projects.activeId, section));
    },

    /** Opens history search, with `query` in its box when given. */
    openHistory: (query?: string): void => {
      leaveNav();
      if (query !== undefined) history.set({ query });
      router.navigate(historyPath());
    },

    openUsage: (): void => {
      leaveNav();
      router.navigate(usagePath());
    },

    /** Leaves history or usage for the page beneath. */
    closeOverlay: (): void => {
      router.dismiss(projects.activeId ? projectPath(projects.activeId) : '/');
    },
  };
};
