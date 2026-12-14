import { EMPTY_USAGE } from '@modelboard/shared';
import type {
  Agent,
  AgentConfigFields,
  AgentId,
  ProjectId,
  TaskId,
  Timestamp,
} from '@modelboard/shared';

export interface NewAgent extends AgentConfigFields {
  id: AgentId;
  projectId: ProjectId;
  parentAgentId: AgentId | null;
  /** The task it is a session of; none: a chat. */
  taskId?: TaskId | null;
  role?: string | null;
}

export const buildAgent = (input: NewAgent, now: Timestamp): Agent => ({
  taskId: null,
  role: null,
  ...input,
  claudeSessionId: null,
  status: 'idle',
  turnStartedAt: null,
  backgroundJobs: 0,
  lastActivityAt: null,
  usage: EMPTY_USAGE,
  context: null,
  handoff: null,
  pendingPickup: null,
  forkedFrom: null,
  closedAt: null,
  createdAt: now,
  updatedAt: now,
});

/** Whether the change needs the agent host to rebuild the agent's session. */
export const changesRuntimeConfig = (agent: Agent, fields: AgentConfigFields): boolean =>
  agent.model !== fields.model ||
  agent.effort !== fields.effort ||
  agent.account !== fields.account;
