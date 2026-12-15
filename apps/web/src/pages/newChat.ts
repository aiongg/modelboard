import {
  Effort,
  ModelId,
  TASK_TITLE_MAX,
  type AgentId,
  type ProjectId,
  type TaskId,
} from '@modelboard/shared';
import { z } from 'zod';
import { chatViewPath, taskChatPath, taskPath, type Route } from '../lib/routing/routes.ts';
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
  const agentId = board.createChat(deps.settings.of(deps.projects.computerOf(folder)).settings);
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
 * Starts what the new chat screen sends `text` to, with `config`'s model and effort: a chat in
 * `folder` (`task` ''), a new task there titled by its first line, or a chat on an open task,
 * which runs on the task's own machine. `slot` pins a new chat or task on the board. Returns the
 * path to open.
 */
export const startFromScreen = (
  deps: {
    readonly projects: ProjectsStore;
    readonly boards: BoardStores;
    readonly settings: SettingsStore;
    readonly tasks: TasksStore;
    readonly agents: AgentsStore;
    readonly slots: BoardSlotsStore;
  },
  choice: {
    readonly folder: ProjectId;
    readonly task: TaskId | 'new' | '';
    readonly slot: number | null;
  },
  text: string,
  config: ChatConfig,
): string => {
  const { projects, tasks, slots } = deps;
  const { folder, task, slot } = choice;
  const machine = projects.machineOf(folder);
  if (task === '') {
    const id = deps.boards.get(folder).createChat({
      ...deps.settings.of(projects.computerOf(folder)).settings,
      defaultModel: config.model,
      defaultEffort: config.effort,
    });
    deps.agents.send(id, text);
    if (slot !== null) slots.place({ kind: 'chat', id, machine }, slot);
    return chatViewPath(id);
  }
  if (task === 'new') {
    const id = tasks.create(folder, titleOf(text));
    tasks.start(id, undefined, text, config);
    if (slot !== null) slots.place({ kind: 'task', id, machine }, slot);
    return taskPath(id);
  }
  return taskChatPath(task, tasks.start(task, undefined, text, config));
};

/**
 * Saves `text` as a to-do in `folder`: a top-level task titled by its first line with the whole
 * text as its brief, and no session. `slot` pins it on the board.
 */
export const saveTodo = (
  deps: {
    readonly projects: ProjectsStore;
    readonly tasks: TasksStore;
    readonly slots: BoardSlotsStore;
  },
  folder: ProjectId,
  text: string,
  slot: number | null,
): TaskId => {
  const id = deps.tasks.create(folder, titleOf(text), text);
  if (slot !== null) {
    deps.slots.place({ kind: 'task', id, machine: deps.projects.machineOf(folder) }, slot);
  }
  return id;
};

/**
 * The folder the new chat screen starts in, in the group of `primary`: `asked` when it is one of
 * the group's folders (the project of the task or chat "+" was pressed on, or the folder chosen),
 * else the folder new chats of the group start in.
 */
export const screenFolder = (
  projects: Pick<ProjectsStore, 'membersOf' | 'folderFor'>,
  primary: ProjectId,
  asked: ProjectId | null,
): ProjectId =>
  asked !== null && projects.membersOf(primary).includes(asked)
    ? asked
    : projects.folderFor(primary);

/** Where the shell finds the project of the task or chat on screen. */
export interface OpenItemProjects {
  taskProject(id: TaskId): ProjectId | undefined;
  agentProject(id: AgentId): ProjectId | undefined;
}

export const openItemProjects = (tasks: TasksStore, agents: AgentsStore): OpenItemProjects => ({
  taskProject: (id) => tasks.task(id)?.projectId,
  agentProject: (id) => (tasks.agent(id) ?? agents.get(id))?.projectId,
});

/** The project of the task or chat `route` shows (a sub-task's own); null for other routes. */
export const openItemProject = (route: Route, open: OpenItemProjects): ProjectId | null => {
  if (route.kind === 'task') return open.taskProject(route.taskId) ?? null;
  if (route.kind === 'chatView') return open.agentProject(route.agentId) ?? null;
  return null;
};

/** The model and effort the new chat screen starts its agent with. */
export interface ChatConfig {
  readonly model: string;
  readonly effort: Effort;
}

const StoredConfig = z.object({ model: ModelId, effort: Effort });

/** The model and effort kept with the new chat screen's draft; null when none is kept. */
export const parseChatConfig = (text: string): ChatConfig | null => {
  if (text === '') return null;
  try {
    const parsed = StoredConfig.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

export const serializeChatConfig = (config: ChatConfig): string => JSON.stringify(config);
