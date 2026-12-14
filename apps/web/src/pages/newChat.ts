import { TASK_TITLE_MAX, type ProjectId, type TaskId } from '@modelboard/shared';
import { chatViewPath } from '../lib/routing/routes.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardSlotsStore } from '../lib/state/boardSlotsStore.svelte.ts';
import type { BoardStores } from '../lib/state/boardStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import type { SettingsStore } from '../lib/state/settingsStore.svelte.ts';
import type { TasksStore } from '../lib/state/tasksStore.svelte.ts';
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
  // In a combined project the chat starts in this instance's folder, else the latest.
  const folder = deps.projects.folderFor(projectId);
  const board = deps.boards.get(folder);
  const agentId = board.createChat(deps.settings.of(deps.projects.machineOf(folder)).settings);
  deps.agents.setDraft(agentId, text);
  if (files.length > 0) {
    agentUploadActions(board, deps.agents, deps.uploads, folder, agentId).attach(files);
  }
  deps.router.navigate(chatViewPath(agentId));
};

/** A task's title from its first message: the first line, cut to length. */
export const titleOf = (text: string): string =>
  (text.split('\n').find((line) => line.trim() !== '') ?? 'New task')
    .trim()
    .slice(0, TASK_TITLE_MAX);

/**
 * Saves `text` as a to-do in `projectId`: a top-level task titled by its first line with the whole
 * text as its brief, and no session. `slot` pins it on the board.
 */
export const saveTodo = (
  deps: {
    readonly projects: ProjectsStore;
    readonly tasks: TasksStore;
    readonly slots: BoardSlotsStore;
  },
  projectId: ProjectId,
  text: string,
  slot: number | null,
): TaskId => {
  const folder = deps.projects.folderFor(projectId);
  const id = deps.tasks.create(folder, titleOf(text), text);
  if (slot !== null) {
    deps.slots.place({ kind: 'task', id, machine: deps.projects.machineOf(folder) }, slot);
  }
  return id;
};
