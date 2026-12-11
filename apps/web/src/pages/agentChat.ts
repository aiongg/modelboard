import {
  DEFAULT_AGENT_TITLE,
  EMPTY_USAGE,
  type Agent,
  type AgentEntry,
  type AgentId,
  type ItemId,
  type MachineId,
  type MessageAttachment,
  type WorkspaceId,
} from '@modelboard/shared';
import type { AgentChatActions, AgentChatData } from '../components/types.ts';
import { nowTimestamp } from '../lib/core/clock.ts';
import type { OutgoingMessage } from '../lib/core/transcript.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { CommandsStore } from '../lib/state/commandsStore.svelte.ts';
import type { MachineSettings, SettingsStore } from '../lib/state/settingsStore.svelte.ts';
import type { UploadsStore } from '../lib/state/uploadsStore.svelte.ts';
import type { AgentUploadActions } from './fileUploads.ts';
import { draftChipView, sentChipView, writtenChipView } from './itemChips.ts';

const NO_ENTRIES: readonly AgentEntry[] = [];
const NO_MESSAGES: readonly OutgoingMessage[] = [];
const NO_ATTACHMENTS: readonly MessageAttachment[] = [];

/** Shown until the agent's record arrives (its window can come first). */
const placeholderAgent = (
  id: AgentId,
  workspaceId: WorkspaceId,
  settings: MachineSettings,
): Agent => {
  const now = nowTimestamp();
  return {
    id,
    workspaceId,
    title: DEFAULT_AGENT_TITLE,
    model: settings.settings.defaultModel,
    effort: settings.settings.defaultEffort,
    account: settings.settings.defaultAccount,
    parentAgentId: null,
    claudeSessionId: null,
    status: 'idle',
    turnStartedAt: null,
    lastActivityAt: null,
    usage: EMPTY_USAGE,
    context: null,
    handoff: null,
    pendingPickup: null,
    createdAt: now,
    updatedAt: now,
  };
};

/**
 * A live view of one agent's chat over the stores: every field reads them when used. Models and
 * accounts are those of `machine`, the instance the workspace lives on (`null`: this one).
 */
export const agentChatData = (
  agents: AgentsStore,
  settings: SettingsStore,
  board: BoardStore,
  commands: CommandsStore,
  id: AgentId,
  workspaceId: WorkspaceId,
  uploads: UploadsStore,
  machine: () => MachineId | null = () => null,
): AgentChatData => {
  const placeholder = placeholderAgent(id, workspaceId, settings.of(machine()));
  return {
    get agent() {
      return agents.get(id) ?? placeholder;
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
        const chip = draftChipView(board, agents, itemId);
        return upload
          ? { ...chip, upload: { progress: upload.progress, error: upload.error } }
          : chip;
      });
    },
    sentChip: (attached) => sentChipView(board, agents, attached),
    writtenChip: (written) => writtenChipView(board, agents, written),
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
      return settings.of(machine()).accounts;
    },
    get quota() {
      return settings.quota(machine());
    },
    agentTitle: (other) => agents.get(other)?.title ?? null,
    get coldLimits() {
      return settings.settings;
    },
    get commands() {
      return commands.get(workspaceId, (agents.get(id) ?? placeholder).account);
    },
  };
};

/** `onOpenItem` also shows the new chat after a pickup. */
export const agentChatActions = (
  agents: AgentsStore,
  board: BoardStore,
  commands: CommandsStore,
  id: AgentId,
  workspaceId: WorkspaceId,
  onOpenItem: (itemId: ItemId) => void,
  uploadActions: AgentUploadActions,
  links: Pick<AgentChatActions, 'linkFile' | 'onOpenFile'>,
  onNeedQuota: () => void,
): AgentChatActions => ({
  ...links,
  onNeedQuota,
  onLoad: () => {
    void agents.ensureEntries(id);
  },
  onConfigure: (patch) => {
    void agents.configure(id, patch);
  },
  onDraft: (text) => {
    agents.setDraft(id, text);
  },
  onNeedCommands: () => {
    const agent = agents.get(id);
    if (agent) void commands.load(workspaceId, agent.account);
  },
  onSend: (text) => {
    agents.send(id, text);
  },
  onPickUp: () => {
    const itemId = board.pickUp(id);
    if (itemId) onOpenItem(itemId);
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
  onStop: () => {
    void agents.interrupt(id);
  },
  onDecide: (requestId, decision) => {
    void agents.decide(id, requestId, decision);
  },
  onDismissError: () => {
    agents.dismissError(id);
  },
});
