import {
  DEFAULT_AGENT_TITLE,
  EMPTY_USAGE,
  type Agent,
  type AgentEntry,
  type AgentId,
  type WorkspaceId,
} from '@modelboard/shared';
import type { AgentChatActions, AgentChatData } from '../components/types.ts';
import { agentActivity } from '../lib/core/agentStatus.ts';
import { nowTimestamp } from '../lib/core/clock.ts';
import { hasPendingPermission, type OutgoingMessage } from '../lib/core/transcript.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { SettingsStore } from '../lib/state/settingsStore.svelte.ts';

const NO_ENTRIES: readonly AgentEntry[] = [];
const NO_MESSAGES: readonly OutgoingMessage[] = [];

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
    createdAt: now,
    updatedAt: now,
  };
};

/** A live view of one agent's chat over the stores: every field reads them when used. */
export const agentChatData = (
  agents: AgentsStore,
  settings: SettingsStore,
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
        lastActivityAt: agent.lastActivityAt,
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
  };
};

export const agentChatActions = (agents: AgentsStore, id: AgentId): AgentChatActions => ({
  onLoad: () => {
    void agents.ensureEntries(id);
  },
  onConfigure: (patch) => {
    void agents.configure(id, patch);
  },
  onDraft: (text) => {
    agents.setDraft(id, text);
  },
  onSend: (text) => {
    agents.send(id, text);
  },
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
