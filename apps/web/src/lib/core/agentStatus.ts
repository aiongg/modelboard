import type { AgentStatus } from '@modelboard/shared';

/** A turn is under way or waiting its turn, so stopping would interrupt something. */
export const isBusy = (status: AgentStatus): boolean =>
  status === 'running' || status === 'queued' || status === 'awaiting_permission';
