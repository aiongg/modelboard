import type { TranscriptGroup } from './transcript.ts';

const isPlain = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
};

/**
 * `next`, with every part equal to the same part of `prev` replaced by `prev`'s: arrays and plain
 * objects are compared by content, anything else by identity.
 */
export const keepEqual = <T>(prev: T, next: T): T => {
  if (Object.is(prev, next)) return prev;
  if (Array.isArray(prev) && Array.isArray(next)) {
    let same = prev.length === next.length;
    const out = next.map((item: unknown, i) => {
      const kept = i < prev.length ? keepEqual(prev[i] as unknown, item) : item;
      if (kept !== prev[i]) same = false;
      return kept;
    });
    return (same ? prev : out) as T;
  }
  if (isPlain(prev) && isPlain(next)) {
    const keys = Object.keys(next);
    let same = keys.length === Object.keys(prev).length;
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      const kept = key in prev ? keepEqual(prev[key], next[key]) : next[key];
      if (kept !== prev[key]) same = false;
      out[key] = kept;
    }
    return (same ? prev : out) as T;
  }
  return next;
};

/**
 * The groups of a rebuilt transcript, keeping each group object that did not change: Svelte
 * then leaves its message alone. Every group read in a message (its markdown, its time) runs
 * again when its group object changes, and the transcript is rebuilt on every streamed chunk.
 */
export const keepUnchangedGroups = (
  prev: readonly TranscriptGroup[],
  next: readonly TranscriptGroup[],
): readonly TranscriptGroup[] => {
  if (prev.length === 0) return next;
  const byId = new Map(prev.map((group) => [group.id, group]));
  return next.map((group) => {
    const before = byId.get(group.id);
    return before === undefined ? group : keepEqual(before, group);
  });
};
