/** A value read from the server: the last answer, kept while a new read runs and when it fails. */
export interface Loadable<T> {
  readonly data: T | null;
  readonly loading: boolean;
  /** The last read failed; `data` may still hold an older answer. */
  readonly error: string | null;
}

export const NOT_LOADED: Loadable<never> = { data: null, loading: false, error: null };

/**
 * The keys to drop so at most `max` remain, oldest first (`keys` in the order they were last
 * set), never one that `keep` holds on to.
 */
export const overflowKeys = <K>(keys: Iterable<K>, max: number, keep: (key: K) => boolean): K[] => {
  const all = [...keys];
  const drop: K[] = [];
  let excess = all.length - max;
  for (const key of all) {
    if (excess <= 0) break;
    if (keep(key)) continue;
    drop.push(key);
    excess--;
  }
  return drop;
};
