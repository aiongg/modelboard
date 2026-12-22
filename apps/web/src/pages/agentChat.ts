import {
  DEFAULT_AGENT_TITLE,
  EMPTY_USAGE,
  type Agent,
  type AgentEntry,
  type AgentId,
  type ItemId,
  type MachineId,
  type MessageAttachment,
  type PermissionRequestId,
  type ProjectId,
  taskKey,
} from '@modelboard/shared';
import type { AgentChatActions, AgentChatData } from '../components/types.ts';
import { nowTimestamp } from '../lib/core/clock.ts';
import { appliedRun, runView } from '../lib/core/runChoice.ts';
import type { OutgoingMessage } from '../lib/core/transcript.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { CommandsStore } from '../lib/state/commandsStore.svelte.ts';
import type { MachinesStore } from '../lib/state/machinesStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import type { MachineSettings, SettingsStore } from '../lib/state/settingsStore.svelte.ts';
import type { TasksStore } from '../lib/state/tasksStore.svelte.ts';
import { questionDraftKey, type TextDrafts } from '../lib/state/textDrafts.svelte.ts';
import type { UploadsStore } from '../lib/state/uploadsStore.svelte.ts';
import type { AgentUploadActions } from './fileUploads.ts';
import { draftChipView, sentChipView, writtenChipView, type WrittenLookup } from './itemChips.ts';

/**
 * How a chat names another agent that messaged it: a task's session by its task's key and title
 * ("MB-40.53 Fix the login"), any other agent by its title; null when it is not known here.
 */
export const senderTitle =
  (agents: AgentsStore, tasks: TasksStore, projects: ProjectsStore) =>
  (id: AgentId): string | null => {
    const taskId = tasks.agent(id)?.taskId ?? agents.get(id)?.taskId ?? null;
    const task = taskId === null ? undefined : tasks.task(taskId);
    if (!task) return agents.get(id)?.title ?? null;
    const key = projects.taskKeyOf(task.projectId);
    return key ? `${taskKey(key, task)} ${task.title}` : task.title;
  };

/** How quotes name an agent: its task's key, else its title. */
export const quoteName =
  (agents: AgentsStore, tasks: TasksStore, projects: ProjectsStore) =>
  (id: AgentId): string => {
    const taskId = tasks.agent(id)?.taskId ?? agents.get(id)?.taskId ?? null;
    const task = taskId === null ? undefined : tasks.task(taskId);
    const key = task ? projects.taskKeyOf(task.projectId) : null;
    if (task && key) return taskKey(key, task);
    return agents.get(id)?.title ?? 'Agent';
  };

const NO_ENTRIES: readonly AgentEntry[] = [];
const NO_MESSAGES: readonly OutgoingMessage[] = [];
const NO_ATTACHMENTS: readonly MessageAttachment[] = [];

/** Shown until the agent's record arrives (its window can come first). */
const placeholderAgent = (id: AgentId, projectId: ProjectId, settings: MachineSettings): Agent => {
  const now = nowTimestamp();
  return {
    id,
    projectId,
    taskId: null,
    role: null,
    title: DEFAULT_AGENT_TITLE,
    model: settings.settings.defaultModel,
    effort: settings.settings.defaultEffort,
    account: settings.settings.defaultAccount,
    parentAgentId: null,
    claudeSessionId: null,
    status: 'idle',
    turnStartedAt: null,
    backgroundJobs: 0,
    backgroundTasks: [],
    waitingPrompts: 0,
    lastActivityAt: null,
    usage: EMPTY_USAGE,
    context: null,
    handoff: null,
    pendingPickup: null,
    forkedFrom: null,
    rewinds: [],
    freshStart: null,
    closedAt: null,
    createdAt: now,
    updatedAt: now,
  };
};

/**
 * A live view of one agent's chat over the stores: every field reads them when used. Models and
 * accounts are those of `machine`, the computer the project is on (`null`: this one).
 */
export const agentChatData = (
  agents: AgentsStore,
  settings: SettingsStore,
  board: BoardStore,
  commands: CommandsStore,
  id: AgentId,
  projectId: ProjectId,
  uploads: UploadsStore,
  written: WrittenLookup,
  machine: () => MachineId | null = () => null,
  machineName: (machine: MachineId | null) => string = () => 'another machine',
  offline: (machine: MachineId | null) => string | null = () => null,
  agentTitle: (other: AgentId) => string | null = (other) => agents.get(other)?.title ?? null,
  /** The agent as the owner's pending writes leave it. */
  shown: (agent: Agent) => Agent = (agent) => agent,
  drafts?: Pick<TextDrafts, 'get'>,
  nameInQuotes: (other: AgentId) => string = (other) => agents.get(other)?.title ?? 'Agent',
): AgentChatData => {
  const placeholder = placeholderAgent(id, projectId, settings.of(machine()));
  return {
    get agent() {
      return shown(agents.get(id) ?? placeholder);
    },
    get entries() {
      return agents.entries.get(id) ?? NO_ENTRIES;
    },
    get delta() {
      return agents.deltas.get(id) ?? null;
    },
    get draft() {
      return agents.drafts.get(id) ?? '';
    },
    get attachments() {
      return (agents.draftAttachments.get(id) ?? NO_ATTACHMENTS).map(({ itemId }) => {
        const upload = uploads.states.get(itemId);
        const chip = draftChipView(board, itemId, {
          rawUrl: written.imageUrl,
          local: uploads.previews.get(itemId),
        });
        return upload
          ? { ...chip, upload: { progress: upload.progress, error: upload.error } }
          : chip;
      });
    },
    sentChip: (attached) => sentChipView(board, attached, { rawUrl: written.imageUrl }),
    writtenChip: (item) => writtenChipView(written, item),
    imageUrl: written.imageUrl,
    get outbox() {
      return agents.outbox.get(id) ?? NO_MESSAGES;
    },
    get loaded() {
      return agents.loaded.has(id);
    },
    get error() {
      return agents.errors.get(id) ?? null;
    },
    get activity() {
      return agents.activity(agents.get(id) ?? placeholder);
    },
    get models() {
      return settings.of(machine()).models;
    },
    get accounts() {
      return settings.pickerAccounts(machine());
    },
    get run() {
      const applied = appliedRun(this.agent, agents.outbox.get(id) ?? NO_MESSAGES);
      return runView(applied, agents.runChoices.get(id));
    },
    get configBlocked() {
      return offline(machine());
    },
    planUsage: (account) => {
      const here = machine();
      const name = account ?? settings.of(here).accounts.find((a) => a.active)?.name;
      const shared = name === undefined ? null : settings.quota(here, name);
      if (shared === null) return null;
      return {
        reading: shared.reading,
        from: shared.machine === here ? null : machineName(shared.machine),
      };
    },
    agentTitle,
    get quoteName() {
      return nameInQuotes(id);
    },
    get coldLimits() {
      return settings.settings;
    },
    get commands() {
      return commands.get(projectId, (agents.get(id) ?? placeholder).account);
    },
    get forkedFrom() {
      const from = agents.get(id)?.forkedFrom;
      return from ? { title: agents.get(from.agentId)?.title ?? from.title } : null;
    },
    questionDraft: (requestId: PermissionRequestId) =>
      drafts?.get(questionDraftKey(requestId)) ?? '',
  };
};

/**
 * Why agents on `machine` can't change model or account now: it is offline, so its list can't be
 * read. Null when they can.
 */
export const offlineNote =
  (machines: MachinesStore) =>
  (machine: MachineId | null): string | null => {
    const known = machine === null ? undefined : machines.get(machine);
    return known && !known.online ? `${known.name} is offline` : null;
  };

/**
 * Where plan usage comes from, and the names of the machines it was read on, for "read on …".
 * Only the hub is asked: a paired machine has no quota route of its own yet.
 */
export const quotaSources = (machines: MachinesStore) => ({
  name: (id: MachineId | null): string =>
    id === null ? 'this machine' : (machines.get(id)?.name ?? 'another machine'),
  asked: (): (MachineId | null)[] => [null],
});

/**
 * `onOpenChat` shows the new chat after a pickup or a fork; `onOpenForkedFrom` the chat this one
 * was forked from, at the message.
 */
export const agentChatActions = (
  agents: AgentsStore,
  board: BoardStore,
  commands: CommandsStore,
  id: AgentId,
  projectId: ProjectId,
  onOpenItem: (itemId: ItemId) => void,
  onOpenChat: (agentId: AgentId) => void,
  uploadActions: AgentUploadActions,
  links: Pick<AgentChatActions, 'linkFile' | 'onOpenFile'>,
  onNeedQuota: () => void,
  onOpenForkedFrom: () => void,
  drafts?: Pick<TextDrafts, 'set'>,
): AgentChatActions => ({
  ...links,
  onNeedQuota,
  onOpenForkedFrom,
  onLoad: () => {
    void agents.ensureEntries(id);
  },
  onConfigure: (patch) => {
    void agents.configure(id, patch);
  },
  onChooseRun: (choice) => {
    agents.chooseRun(id, choice);
  },
  onDraft: (text) => {
    agents.setDraft(id, text);
  },
  onNeedCommands: () => {
    const agent = agents.get(id);
    if (agent) void commands.load(projectId, agent.account);
  },
  onSend: (text) => {
    agents.send(id, text);
  },
  onPickUp: () => {
    const next = board.pickUp(id);
    if (next) onOpenChat(next);
  },
  onFork: (entryId) => {
    const next = board.fork(id, entryId);
    if (next) onOpenChat(next);
  },
  onRewind: (entryId) => {
    board.rewind(id, entryId);
  },
  onHandOff: () => {
    agents.handOff(id);
  },
  onDetach: (itemId) => {
    uploadActions.detach(itemId);
  },
  onAttachFiles: (list) => {
    uploadActions.attach(list);
  },
  onRetryUpload: (itemId) => {
    uploadActions.retry(itemId);
  },
  onOpenItem,
  onRetry: (messageId) => {
    agents.retry(id, messageId);
  },
  onDiscard: (messageId) => {
    agents.discard(id, messageId);
  },
  loadStepEntries: (toolUseId) => agents.listStepEntries(id, toolUseId),
  onStop: () => {
    void agents.interrupt(id);
  },
  onDecide: (requestId, decision) => {
    void agents.decide(id, requestId, decision);
  },
  onQuestionDraft: (requestId, draft) => {
    drafts?.set(questionDraftKey(requestId), draft);
  },
  onAnswerQuestion: (requestId, answers) => {
    void agents.decide(id, requestId, 'allow', answers).then((sent) => {
      if (sent) drafts?.set(questionDraftKey(requestId), '');
    });
  },
  onDismissError: () => {
    agents.dismissError(id);
  },
});
