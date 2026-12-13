import type { ProjectId, Rect } from '@modelboard/shared';
import { byRecent } from '../lib/core/tabs.ts';
import { chatViewPath } from '../lib/routing/routes.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import type { BoardSlotsStore } from '../lib/state/boardSlotsStore.svelte.ts';
import type { BoardStores } from '../lib/state/boardStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import type { SettingsStore } from '../lib/state/settingsStore.svelte.ts';
import { navKey } from '../lib/state/tasksStore.svelte.ts';
import { zoomHandoff } from '../lib/state/zoomHandoff.ts';

export interface NewChatDeps {
  readonly projects: ProjectsStore;
  readonly boards: BoardStores;
  readonly settings: SettingsStore;
  readonly slots: BoardSlotsStore;
  readonly router: Router;
  /** No project is open: asks for a folder. */
  readonly pickFolder: () => void;
}

/** Where a new chat goes on the board: the slot, and the rect it zooms in from. */
export interface NewChatSlot {
  readonly slot: number;
  readonly from: Rect;
}

/**
 * Starts a chat in `projectId`, else the most recent project, and opens it; given a board slot,
 * pins it there and zooms in from the slot.
 */
export const startChat = (deps: NewChatDeps, projectId: ProjectId | null, at?: NewChatSlot) => {
  const { projects, boards, settings, slots, router } = deps;
  const target = projectId ?? byRecent(projects.tabs)[0]?.id ?? null;
  if (target === null) {
    deps.pickFolder();
    return;
  }
  const board = boards.get(target);
  board.ensureLoaded();
  const start = () => {
    const size = board.newWindowSize('agent');
    const defaults = settings.of(projects.machineOf(target)).settings;
    const itemId = board.createAgent(board.freeRectNear({ x: 0, y: 0 }, size), defaults);
    const item = itemId === null ? undefined : board.items.get(itemId);
    if (item?.kind !== 'agent') return;
    const agentId = item.data.agentId;
    if (at) {
      slots.place({ kind: 'chat', id: agentId, machine: projects.machineOf(target) }, at.slot);
      zoomHandoff.open(navKey('chat', agentId), at.from);
    }
    router.navigate(chatViewPath(agentId));
  };
  if (board.loadState.kind === 'ready') start();
  else void board.load().then(start);
};
