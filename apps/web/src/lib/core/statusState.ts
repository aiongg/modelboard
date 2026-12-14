import type { AgentStatus, TaskStatus } from '@modelboard/shared';

/** The one status every task, chat and sub-agent shows, out of its finer status. */
export type StatusState = 'working' | 'idle' | 'todo' | 'done';

export const taskState = (status: TaskStatus): StatusState => {
  switch (status) {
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

/** A chat's state from its agent's status; a closed chat is done. */
export const chatState = (status: AgentStatus, closed = false): StatusState => {
  if (closed) return 'done';
  return status === 'running' || status === 'queued' ? 'working' : 'idle';
};

export const STATUS_LABEL: Readonly<Record<StatusState, string>> = {
  working: 'Working: an agent is running',
  idle: 'Idle: the agent finished, your move',
  todo: 'To do: no chat has started yet',
  done: 'Done',
};
