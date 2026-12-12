import { centredRect, type AgentId, type WorkspaceId } from '@modelboard/shared';
import type { WorkspaceChatView } from '../components/types.ts';
import { tabAfterClose } from '../lib/core/tabs.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import {
  agentPath,
  historyPath,
  settingsPath,
  usagePath,
  workspacePath,
  type SettingsSection,
} from '../lib/routing/routes.ts';
import { TABS, tabPath } from '../lib/routing/tabs.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { DevicePrefsStore } from '../lib/state/devicePrefsStore.svelte.ts';
import type { HistoryStore } from '../lib/state/historyStore.svelte.ts';
import type { ViewportStore } from '../lib/state/viewportStore.svelte.ts';
import type { WorkspacesStore } from '../lib/state/workspacesStore.svelte.ts';

export interface ShellActionDeps {
  readonly router: Router;
  readonly workspaces: WorkspacesStore;
  readonly devicePrefs: DevicePrefsStore;
  readonly camera: ViewportStore;
  readonly history: HistoryStore;
  /** The shown workspace's board. */
  readonly board: () => BoardStore | null;
  /** After a pick in the navigation drawer. */
  readonly leaveNav: () => void;
}

/** Where the shell's navigation goes: workspaces, chats, tabs and the overlay routes. */
export const shellActions = ({
  router,
  workspaces,
  devicePrefs,
  camera,
  history,
  board: shownBoard,
  leaveNav,
}: ShellActionDeps) => {
  const selectWorkspace = (id: string): void => {
    router.navigate(workspacePath(id as WorkspaceId));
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
    // Large screens open it in the first free slot; small ones in the middle of the view.
    const rect = camera.levelsOn
      ? board.freeRectNear(camera.worldCentre)
      : centredRect(camera.worldCentre, board.newWindowSize('agent'));
    board.reopenAgent(agentId, rect);
    router.navigate(agentPath(board.workspaceId, agentId));
  };

  return {
    selectWorkspace,
    openChat,

    /** Goes to a chat of any workspace, in its own workspace. */
    openWorkspaceChat: (chat: WorkspaceChatView): void => {
      if (chat.workspaceId === shownBoard()?.workspaceId) {
        openChat(chat.id);
        return;
      }
      leaveNav();
      router.navigate(agentPath(chat.workspaceId as WorkspaceId, chat.id as AgentId));
    },

    /** From the navigation: goes to the workspace's board. */
    pickWorkspace: (id: string): void => {
      leaveNav();
      selectWorkspace(id);
    },

    selectTab: (id: string): void => {
      const target = TABS.find((t) => t === id);
      if (!target) return;
      router.navigate(tabPath(target, workspaces.activeId, devicePrefs.lastChat));
    },

    closeTab: (id: string): void => {
      const closing = id as WorkspaceId;
      const wasActive = closing === workspaces.activeId;
      if (devicePrefs.lastChat?.workspaceId === closing) devicePrefs.setLastChat(null);
      const next = tabAfterClose(workspaces.tabs, closing);
      workspaces.close(closing);
      if (wasActive) router.navigate(next ? workspacePath(next) : '/');
    },

    openSettings: (section: SettingsSection | null = null): void => {
      leaveNav();
      router.navigate(settingsPath(workspaces.activeId, section));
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
      router.dismiss(workspaces.activeId ? workspacePath(workspaces.activeId) : '/');
    },
  };
};
