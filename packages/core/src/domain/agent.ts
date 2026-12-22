import { z } from 'zod';
import { AgentRewind, BackgroundTask, EMPTY_USAGE } from '@modelboard/shared';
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
});

/** Whether the change needs the agent host to rebuild the agent's session. */
export const changesRuntimeConfig = (agent: Agent, fields: AgentConfigFields): boolean =>
  agent.model !== fields.model ||
  agent.effort !== fields.effort ||
  agent.account !== fields.account;

const BackgroundTasks = z.array(BackgroundTask);

/**
 * The stored `background_tasks` column. Rows written by releases before it have none; details
 * that don't parse are dropped, since `backgroundJobs` still counts the jobs.
 */
export const parseBackgroundTasks = (column: unknown): BackgroundTask[] => {
  if (typeof column !== 'string') return [];
  try {
    const parsed = BackgroundTasks.safeParse(JSON.parse(column));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
};

const Rewinds = z.array(AgentRewind);

/** The stored `rewinds` column; null for a chat never rewound. */
export const parseRewinds = (column: string | null): AgentRewind[] =>
  column === null ? [] : Rewinds.parse(JSON.parse(column));
