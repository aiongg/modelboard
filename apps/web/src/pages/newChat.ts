import {
  accountRefOf,
  AccountRef,
  DEFAULT_TASK_TITLE,
  Effort,
  findAccount,
  MachineId,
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
import type { MachineSettings, SettingsStore } from '../lib/state/settingsStore.svelte.ts';
import { navKey, type TasksStore } from '../lib/state/tasksStore.svelte.ts';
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

/** A to-do's title from its first line, cut to length. */
export const titleOf = (text: string): string =>
  (text.split('\n').find((line) => line.trim() !== '') ?? 'New task')
    .trim()
    .slice(0, TASK_TITLE_MAX);

/**
 * Starts what the new chat screen sends `text` to, with `config`'s model, effort and account
 * (null: the machine's active one, when it lists no accounts): a chat in
 * `folder` (`task` ''), a new task there (titled by its chat's generated title), or a chat on an open task,
 * which runs on the task's own machine. `slot` pins a new chat or task on the board. Returns the
 * path to open.
 */
export const startFromScreen = (
  deps: {
    readonly boards: BoardStores;
    readonly tasks: TasksStore;
    readonly agents: AgentsStore;
    readonly slots: BoardSlotsStore;
    /** Told the `navKey` of the new task or chat. */
    readonly onCreated?: (key: string) => void;
  },
  choice: {
    readonly folder: ProjectId;
    readonly task: TaskId | 'new' | '';
    readonly slot: number | null;
  },
  text: string,
  config: StartConfig,
): string => {
  const { tasks, slots } = deps;
  const { folder, task, slot } = choice;
  if (task === '') {
    const id = deps.boards.get(folder).createChat({
      defaultModel: config.model,
      defaultEffort: config.effort,
      defaultAccount: config.account,
    });
    deps.agents.send(id, text);
    deps.onCreated?.(navKey('chat', id));
    if (slot !== null) slots.place({ kind: 'chat', id }, slot);
    return chatViewPath(id);
  }
  const session = {
    model: config.model,
    effort: config.effort,
    ...(config.account !== null && { account: config.account }),
  };
  if (task === 'new') {
    const id = tasks.create(folder, DEFAULT_TASK_TITLE);
    tasks.start(id, undefined, text, session);
    deps.onCreated?.(navKey('task', id));
    if (slot !== null) slots.place({ kind: 'task', id }, slot);
    return taskPath(id);
  }
  return taskChatPath(task, tasks.start(task, undefined, text, session));
};

/**
 * Saves `text` as a to-do in `folder`: a top-level task titled by its first line with the whole
 * text as its brief, and no session. `slot` pins it on the board.
 */
export const saveTodo = (
  deps: {
    readonly tasks: TasksStore;
    readonly slots: BoardSlotsStore;
  },
  folder: ProjectId,
  text: string,
  slot: number | null,
): TaskId => {
  const id = deps.tasks.create(folder, titleOf(text), text);
  if (slot !== null) deps.slots.place({ kind: 'task', id }, slot);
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

/**
 * The project the top "+" starts a chat in: that of the task or chat on screen, else the one
 * the owner last started a chat in (`recent`, newest first) that the current group holds, else
 * the group's first project. Null when the group has none.
 */
export const newChatProject = (
  onScreen: ProjectId | null,
  recent: readonly ProjectId[],
  group: readonly ProjectId[],
): ProjectId | null => onScreen ?? recent.find((id) => group.includes(id)) ?? group[0] ?? null;

/** The account picked on the new chat screen, for the machine it was picked on (null: here). */
export interface PickedAccount {
  readonly machine: MachineId | null;
  /** An `AccountRef`; named `name` in drafts kept before login emails. */
  readonly name: AccountRef;
}

/** The model and effort the new chat screen starts its agent with, and the account picked. */
export interface ChatConfig {
  readonly model: string;
  readonly effort: Effort;
  readonly account?: PickedAccount | undefined;
}

/** What an agent started from the new chat screen runs with. */
export interface StartConfig {
  readonly model: string;
  readonly effort: Effort;
  readonly account: string | null;
}

/**
 * The account a chat from the new chat screen starts on, on `machine` (null: here): the one
 * picked there while that machine lists it, else its default (the hub's `defaultAccount`, which a
 * moved machine has none of), else its active account. Null only when it lists no accounts.
 */
export const screenAccount = (
  picked: PickedAccount | undefined,
  machine: MachineId | null,
  choices: Pick<MachineSettings, 'settings' | 'accounts'>,
): string | null => {
  const { accounts } = choices;
  if (picked?.machine === machine && findAccount(accounts, picked.name) !== undefined) {
    return picked.name;
  }
  if (choices.settings.defaultAccount !== null) return choices.settings.defaultAccount;
  const fallback = accounts.find((a) => a.active) ?? accounts[0];
  return fallback === undefined ? null : accountRefOf(fallback);
};

const StoredConfig = z.object({
  model: ModelId,
  effort: Effort,
  account: z.object({ machine: MachineId.nullable(), name: AccountRef }).optional(),
});

/** The model, effort and account kept with the new chat screen's draft; null when none is kept. */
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
