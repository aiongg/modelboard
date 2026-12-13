import type { TaskId } from '@modelboard/shared';

/** A task another can merge into, as the picker lists it. */
export interface MergeCandidate {
  readonly id: TaskId;
  /** `MD-40`. */
  readonly key: string;
  readonly title: string;
  /** Earlier keys, such as those of tasks merged into it. */
  readonly aliases: readonly string[];
}

/**
 * The candidates whose key, earlier keys or title hold every word of `query`, at most `limit`:
 * a key or earlier key equal to the query first, then keys starting with it, then the rest, each
 * group in the order given. An empty query lists the first `limit`.
 */
export const rankMergeCandidates = (
  candidates: readonly MergeCandidate[],
  query: string,
  limit: number,
): MergeCandidate[] => {
  const q = query.trim().toLowerCase();
  if (q === '') return candidates.slice(0, limit);
  const words = q.split(/\s+/);
  const rank = (c: MergeCandidate): number => {
    const keys = [c.key, ...c.aliases].map((k) => k.toLowerCase());
    if (keys.includes(q)) return 0;
    if (keys.some((k) => k.startsWith(q))) return 1;
    return 2;
  };
  return candidates
    .filter((c) => {
      const text = `${c.key} ${c.aliases.join(' ')} ${c.title}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .map((c, index) => ({ c, index, rank: rank(c) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, limit)
    .map(({ c }) => c);
};
