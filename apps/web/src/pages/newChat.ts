import type { ProjectId } from '@modelboard/shared';
import { chatViewPath } from '../lib/routing/routes.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardSlotsStore } from '../lib/state/boardSlotsStore.svelte.ts';
import type { BoardStores } from '../lib/state/boardStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import type { SettingsStore } from '../lib/state/settingsStore.svelte.ts';
import type { UploadsStore } from '../lib/state/uploadsStore.svelte.ts';
import { agentUploadActions } from './fileUploads.ts';

export interface NewChatDeps {
  readonly projects: ProjectsStore;
  readonly boards: BoardStores;
  readonly settings: SettingsStore;
  readonly slots: BoardSlotsStore;
  readonly router: Router;
}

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
