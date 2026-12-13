/** One task or chat that may appear in Recent. */
export interface RecentCandidate {
  readonly key: string;
  /** When it was last opened here or changed, whichever is later (ISO timestamps compare as text). */
  readonly at: string;
  /** It has a question for the owner. */
  readonly asks: boolean;
}

/** How many rows Recent shows. */
export const RECENT_LIMIT = 10;

/**
 * The keys Recent shows, given the keys it showed before. The `limit` most recent candidates
 * are chosen, those with a question for the owner first. Within each of the two groups, a row
 * shown before keeps its place relative to the other kept rows, and rows new to the list enter
 * at the top, newest first, so the list does not reshuffle under the pointer as times change.
 */
export const recentOrder = (
  candidates: readonly RecentCandidate[],
  previous: readonly string[],
  limit: number = RECENT_LIMIT,
): string[] => {
  const byRecency = [...candidates].sort((a, b) =>
    a.asks !== b.asks ? (a.asks ? -1 : 1) : b.at.localeCompare(a.at),
  );
  const chosen = byRecency.slice(0, limit);
  const place = new Map(previous.map((key, i) => [key, i]));
  const group = (asks: boolean): string[] => {
    const members = chosen.filter((c) => c.asks === asks);
    const fresh = members.filter((c) => !place.has(c.key)).map((c) => c.key);
    const kept = members
      .filter((c) => place.has(c.key))
      .sort((a, b) => (place.get(a.key) ?? 0) - (place.get(b.key) ?? 0))
      .map((c) => c.key);
    return [...fresh, ...kept];
  };
  return [...group(true), ...group(false)];
};
