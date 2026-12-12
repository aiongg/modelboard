import { EMPTY_USAGE } from '@modelboard/shared';
import type { Agent, AgentConfigFields, AgentId, Timestamp, WorkspaceId } from '@modelboard/shared';

export interface NewAgent extends AgentConfigFields {
  id: AgentId;
  workspaceId: WorkspaceId;
  parentAgentId: AgentId | null;
}

export const buildAgent = (input: NewAgent, now: Timestamp): Agent => ({
  ...input,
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
});

/** Whether the change needs the agent host to rebuild the agent's session. */
export const changesRuntimeConfig = (agent: Agent, fields: AgentConfigFields): boolean =>
  agent.model !== fields.model ||
  agent.effort !== fields.effort ||
  agent.account !== fields.account;
