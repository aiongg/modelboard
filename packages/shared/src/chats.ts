import type { Agent } from './agent.ts';

// A closed chat is an agent of the workspace without a window on the board. Its record and
// transcript stay, so it can be reopened.

/** When the chat last did something: its last turn, else when it was created. */
export const chatActivityAt = (agent: Pick<Agent, 'lastActivityAt' | 'createdAt'>): string =>
  agent.lastActivityAt ?? agent.createdAt;

/** Newest activity first. */
export const byRecentActivity = <T extends Pick<Agent, 'lastActivityAt' | 'createdAt'>>(
  agents: Iterable<T>,
): T[] => [...agents].sort((a, b) => chatActivityAt(b).localeCompare(chatActivityAt(a)));

/** Whether every word of `query` appears in `title`, ignoring case. An empty query matches. */
export const titleMatches = (title: string, query: string): boolean => {
  const lower = title.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '')
    .every((word) => lower.includes(word));
};
