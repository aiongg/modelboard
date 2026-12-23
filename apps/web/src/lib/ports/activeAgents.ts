import type { ActiveAgent } from '@modelboard/shared';

/**
 * A live feed of the agents that run or worked lately, on every computer. Each list replaces the
 * last; `close` stops the feed for good.
 */
export type ConnectActiveAgents = (onSnapshot: (agents: readonly ActiveAgent[]) => void) => {
  close(): void;
};
