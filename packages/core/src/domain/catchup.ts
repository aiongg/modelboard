import type { AgentId, TaskCatchup, TaskId, Timestamp } from '@modelboard/shared';

/** How far refreshes have read, so the next reads only what is newer. */
export interface CatchupCovers {
  /** Per chat (agent id): the time of the last transcript entry a refresh has read. */
  chats: Record<AgentId, Timestamp>;
  /** Cards are read after this time. */
  until: Timestamp | null;
  /**
   * Per sub-task: a hash of what a refresh read of it (lifecycle, state, close summary, catch-up).
   * Its `updatedAt` moves on changes that say nothing, such as the owner opening it.
   */
  subtasks: Record<TaskId, string>;
}

export interface StoredCatchup extends TaskCatchup {
  covers: CatchupCovers;
}

export const NO_COVERS: CatchupCovers = { chats: {}, until: null, subtasks: {} };

const stringRecord = <K extends string, V extends string>(value: unknown): Record<K, V> => {
  const read = {} as Record<K, V>;
  if (typeof value !== 'object' || value === null) return read;
  for (const [key, v] of Object.entries(value)) if (typeof v === 'string') read[key as K] = v as V;
  return read;
};

/** The stored cursor; anything unreadable counts as no cursor, so a refresh reads everything. */
export const parseCovers = (json: string): CatchupCovers => {
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value !== 'object' || value === null) return NO_COVERS;
    const { chats, until, subtasks } = value as {
      chats?: unknown;
      until?: unknown;
      subtasks?: unknown;
    };
    return {
      chats: stringRecord<AgentId, Timestamp>(chats),
      until: typeof until === 'string' ? (until as Timestamp) : null,
      subtasks: stringRecord<TaskId, string>(subtasks),
    };
  } catch {
    return NO_COVERS;
  }
};
