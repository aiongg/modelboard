import type { Agent } from './agent.ts';

// A closed chat is an agent of the project without a window on the board. Its record and
// transcript stay, so it can be reopened.

type Turns = Pick<Agent, 'turnStartedAt' | 'lastActivityAt'>;

/**
 * When the agent's last turn started or ended, or null before its first. A turn counts from its
 * start, so a chat the user just wrote in is recent while the agent still works on the reply.
 */
export const lastTurnAt = ({ turnStartedAt, lastActivityAt }: Turns): string | null =>
  turnStartedAt !== null && (lastActivityAt === null || turnStartedAt > lastActivityAt)
    ? turnStartedAt
    : lastActivityAt;

/** When the chat last did something: its last turn, else when it was created. */
export const chatActivityAt = (agent: Turns & Pick<Agent, 'createdAt'>): string =>
  lastTurnAt(agent) ?? agent.createdAt;

/** Newest activity first. */
export const byRecentActivity = <T extends Turns & Pick<Agent, 'createdAt'>>(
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
