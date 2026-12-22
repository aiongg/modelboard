import { waitsOnOwner, worksInBackground } from '@modelboard/shared';
import type { AgentStatus, TaskStatus } from '@modelboard/shared';

/** The one status every task, chat and sub-agent shows, out of its finer status. */
export type StatusState = 'asks' | 'working' | 'idle' | 'todo' | 'done';

export const taskState = (status: TaskStatus): StatusState => {
  switch (status) {
    case 'asks_you':
      return 'asks';
    case 'working':
    case 'queued':
      return 'working';
    case 'todo':
      return 'todo';
    case 'done':
    case 'dropped':
      return 'done';
    default:
      return 'idle';
  }
};

/** What a chat's state derives from; agents from earlier releases may lack the counts. */
export interface ChatStateInput {
  readonly status: AgentStatus;
  readonly backgroundJobs?: number;
  readonly waitingPrompts?: number;
}

/**
 * A chat's state from its agent: asking while a prompt waits on the owner, working in a turn, waiting for one, or between turns while its
 * background jobs run; a closed chat is done.
 */
export const chatState = (agent: ChatStateInput, closed = false): StatusState => {
  if (closed) return 'done';
  const { status } = agent;
  if (waitsOnOwner(agent)) return 'asks';
  return status === 'running' || status === 'queued' || worksInBackground(agent)
    ? 'working'
    : 'idle';
};

/** The label of a chat's state, naming the background jobs it waits for. */
export const chatStateLabel = (agent: ChatStateInput, closed = false): string => {
  const state = chatState(agent, closed);
  if (state !== 'working' || !worksInBackground(agent)) return STATUS_LABEL[state];
  const jobs = agent.backgroundJobs ?? 0;
  return `Working: waiting for ${String(jobs)} background job${jobs === 1 ? '' : 's'}`;
};

export const STATUS_LABEL: Readonly<Record<StatusState, string>> = {
  asks: 'Needs your answer',
  working: 'Working: an agent is running',
  idle: 'Idle: the agent finished, your move',
  todo: 'To do: no chat has started yet',
  done: 'Done',
};
