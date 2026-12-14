import type { AgentId, TaskCatchup, Timestamp } from '@modelboard/shared';

/** How far refreshes have read, so the next reads only what is newer. */
export interface CatchupCovers {
  /** Per chat (agent id): the time of the last transcript entry a refresh has read. */
  chats: Record<AgentId, Timestamp>;
  /** Sub-task changes and cards are read after this time. */
  until: Timestamp | null;
}

export interface StoredCatchup extends TaskCatchup {
  covers: CatchupCovers;
}

export const NO_COVERS: CatchupCovers = { chats: {}, until: null };

/** The stored cursor; anything unreadable counts as no cursor, so a refresh reads everything. */
export const parseCovers = (json: string): CatchupCovers => {
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value !== 'object' || value === null) return { chats: {}, until: null };
    const { chats, until } = value as { chats?: unknown; until?: unknown };
    const read: CatchupCovers['chats'] = {};
    if (typeof chats === 'object' && chats !== null) {
      for (const [id, at] of Object.entries(chats)) {
        if (typeof at === 'string') read[id as AgentId] = at as Timestamp;
      }
    }
    return { chats: read, until: typeof until === 'string' ? (until as Timestamp) : null };
  } catch {
    return { chats: {}, until: null };
  }
};
