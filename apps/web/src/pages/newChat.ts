import type { ProjectId, Rect } from '@modelboard/shared';
import { byRecent } from '../lib/core/tabs.ts';
import { chatViewPath } from '../lib/routing/routes.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardSlotsStore } from '../lib/state/boardSlotsStore.svelte.ts';
import type { BoardStores } from '../lib/state/boardStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import type { SettingsStore } from '../lib/state/settingsStore.svelte.ts';
import type { UploadsStore } from '../lib/state/uploadsStore.svelte.ts';
import { navKey } from '../lib/state/tasksStore.svelte.ts';
import { zoomHandoff } from '../lib/state/zoomHandoff.ts';
import { agentUploadActions } from './fileUploads.ts';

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
  const defaults = settings.of(projects.machineOf(target)).settings;
  const agentId = boards.get(target).createChat(defaults);
  if (at) {
    slots.place({ kind: 'chat', id: agentId, machine: projects.machineOf(target) }, at.slot);
    zoomHandoff.open(navKey('chat', agentId), at.from);
  }
  router.navigate(chatViewPath(agentId));
};

/** Starts a chat in `projectId` with `text` as its unsent draft and `files` attached, and opens it. */
export const startChatWith = (
  deps: NewChatDeps & { readonly agents: AgentsStore; readonly uploads: UploadsStore },
  projectId: ProjectId,
  text: string,
  files: readonly File[],
) => {
  const board = deps.boards.get(projectId);
  const agentId = board.createChat(deps.settings.of(deps.projects.machineOf(projectId)).settings);
  deps.agents.setDraft(agentId, text);
  if (files.length > 0) {
    agentUploadActions(board, deps.agents, deps.uploads, projectId, agentId).attach(files);
  }
  deps.router.navigate(chatViewPath(agentId));
};
