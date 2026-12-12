import type { GithubDetailResponse, GithubItemsResponse } from '@modelboard/shared';
import type { GithubSource } from '../domain/ports.ts';

interface Entry {
  readonly at: number;
  readonly result: Promise<{ ok: boolean }>;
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
    const key = `items\0${cwd}\0${repo.toLowerCase()}#${sorted.join(',')}`;
    return reorder(
      this.#share(key, () => this.#inner.items(repo, sorted, cwd)),
      numbers,
    );
  }

  detail(repo: string, number: number, cwd: string): Promise<GithubDetailResponse> {
    const key = `detail\0${cwd}\0${repo.toLowerCase()}#${String(number)}`;
    return this.#share(key, () => this.#inner.detail(repo, number, cwd));
  }

  pullRequestDiff(
    repo: string,
    number: number,
    cwd: string,
  ): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
    const key = `diff\0${cwd}\0${repo.toLowerCase()}#${String(number)}`;
    return this.#share(key, () => this.#inner.pullRequestDiff(repo, number, cwd));
  }

  /** Each key always holds the same kind of response, so the cast below holds. */
  #share<R extends { ok: boolean }>(key: string, load: () => Promise<R>): Promise<R> {
    const now = this.#now();
    for (const [k, e] of this.#entries) if (now - e.at >= this.#ttlMs) this.#entries.delete(k);
    const hit = this.#entries.get(key);
    if (hit) return hit.result as Promise<R>;
    const result = load();
    this.#entries.set(key, { at: now, result });
    const forget = () => {
      if (this.#entries.get(key)?.result === result) this.#entries.delete(key);
    };
    result.then((r) => {
      if (!r.ok) forget();
    }, forget);
    return result;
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
  detail: () => Promise.resolve({ ok: false, message: 'GitHub is not available here' }),
  pullRequestDiff: () => Promise.resolve({ ok: false, message: 'GitHub is not available here' }),
};
