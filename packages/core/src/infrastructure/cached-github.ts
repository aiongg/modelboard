import type { GithubItemsResponse } from '@modelboard/shared';
import type { GithubSource } from '../domain/ports.ts';

interface Entry {
  readonly at: number;
  readonly result: Promise<GithubItemsResponse>;
}

/**
 * Shares results between callers for `ttlMs`: several open windows and their polls cost one
 * GitHub call. Concurrent requests share the call in flight; failures are not kept.
 */
export class CachedGithub implements GithubSource {
  readonly #inner: GithubSource;
  readonly #ttlMs: number;
  readonly #now: () => number;
  readonly #entries = new Map<string, Entry>();

  constructor(inner: GithubSource, ttlMs = 30_000, now: () => number = Date.now) {
    this.#inner = inner;
    this.#ttlMs = ttlMs;
    this.#now = now;
  }

  items(repo: string, numbers: readonly number[], cwd: string): Promise<GithubItemsResponse> {
    const sorted = [...new Set(numbers)].sort((a, b) => a - b);
    const key = `${cwd}\0${repo.toLowerCase()}#${sorted.join(',')}`;
    const now = this.#now();
    for (const [k, e] of this.#entries) if (now - e.at >= this.#ttlMs) this.#entries.delete(k);
    const hit = this.#entries.get(key);
    if (hit) return reorder(hit.result, numbers);
    const result = this.#inner.items(repo, sorted, cwd);
    this.#entries.set(key, { at: now, result });
    const forget = () => {
      if (this.#entries.get(key)?.result === result) this.#entries.delete(key);
    };
    result.then((r) => {
      if (!r.ok) forget();
    }, forget);
    return reorder(result, numbers);
  }
}

/** The cached list is in sorted order; callers get theirs, without duplicates. */
const reorder = async (
  result: Promise<GithubItemsResponse>,
  numbers: readonly number[],
): Promise<GithubItemsResponse> => {
  const r = await result;
  if (!r.ok) return r;
  const order = [...new Set(numbers)];
  const byNumber = new Map(r.items.map((i) => [i.number, i]));
  return { ...r, items: order.flatMap((n) => byNumber.get(n) ?? []) };
};

/** For processes and tests that never read GitHub. */
export const NO_GITHUB: GithubSource = {
  items: () => Promise.resolve({ ok: false, message: 'GitHub is not available here' }),
};
