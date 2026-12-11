import {
  DEFAULT_AGENT_TITLE,
  EMPTY_USAGE,
  type Agent,
  type AgentEntry,
  type AgentId,
  type ItemId,
  type ItemKind,
  type MessageAttachment,
  type WorkspaceId,
} from '@modelboard/shared';
import Paperclip from '@lucide/svelte/icons/paperclip';
import { BOARD_ITEM_KINDS } from '../boardItems/registry.ts';
import type {
  AgentChatActions,
  AgentChatData,
  AttachmentChipView,
  IconComponent,
} from '../components/types.ts';
import { draftChip, itemLabel, sentChip, type ItemLabel } from '../lib/core/attachments.ts';
import { agentActivity, newsEndedAt } from '../lib/core/agentStatus.ts';
import { nowTimestamp } from '../lib/core/clock.ts';
import {
  hasPendingPermission,
  type AttachedItem,
  type OutgoingMessage,
} from '../lib/core/transcript.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { CommandsStore } from '../lib/state/commandsStore.svelte.ts';
import type { SettingsStore } from '../lib/state/settingsStore.svelte.ts';
import type { Agents, Board } from './boardActions.ts';

const NO_ENTRIES: readonly AgentEntry[] = [];
const NO_MESSAGES: readonly OutgoingMessage[] = [];
const NO_ATTACHMENTS: readonly MessageAttachment[] = [];

const kindIcon = (kind: ItemKind | null): IconComponent =>
  (kind && BOARD_ITEM_KINDS[kind].tool?.icon) ?? Paperclip;

/** Kind and title of an item on the board now, or null when it is not there. */
export const boardItemLabel = (board: Board, agents: Agents, itemId: ItemId): ItemLabel | null => {
  const item = board.items.get(itemId);
  return item ? itemLabel(item, (id) => agents.get(id)?.title ?? null) : null;
};

export const draftChipView = (board: Board, agents: Agents, itemId: ItemId): AttachmentChipView => {
  const chip = draftChip(itemId, boardItemLabel(board, agents, itemId));
  return { ...chip, icon: kindIcon(chip.kind) };
};

export const sentChipView = (
  board: Board,
  agents: Agents,
  attached: AttachedItem,
): AttachmentChipView => {
  const chip = sentChip(attached, boardItemLabel(board, agents, attached.itemId));
  return { ...chip, icon: kindIcon(chip.kind) };
};

/** Shown until the agent's record arrives (its window can come first). */
const placeholderAgent = (
  id: AgentId,
  workspaceId: WorkspaceId,
  settings: SettingsStore,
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
    createdAt: now,
    updatedAt: now,
  };
};

/** A live view of one agent's chat over the stores: every field reads them when used. */
export const agentChatData = (
  agents: AgentsStore,
  settings: SettingsStore,
  board: BoardStore,
  commands: CommandsStore,
  id: AgentId,
  workspaceId: WorkspaceId,
): AgentChatData => {
  const placeholder = placeholderAgent(id, workspaceId, settings);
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
      return (agents.draftAttachments.get(id) ?? NO_ATTACHMENTS).map(({ itemId }) =>
        draftChipView(board, agents, itemId),
      );
    },
    sentChip: (attached) => sentChipView(board, agents, attached),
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
      const agent = agents.get(id) ?? placeholder;
      return agentActivity({
        status: agent.status,
        lastActivityAt: newsEndedAt(agent),
        seenAt: agents.seenAt(id),
        pendingPermission: hasPendingPermission(agents.entries.get(id) ?? NO_ENTRIES),
      });
    },
    get models() {
      return settings.models;
    },
    get accounts() {
      return settings.accounts;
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
  files: Pick<AgentChatActions, 'linkFile' | 'onOpenFile'>,
): AgentChatActions => ({
  ...files,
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
  onDetach: (itemId) => {
    agents.detachItem(id, itemId);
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
