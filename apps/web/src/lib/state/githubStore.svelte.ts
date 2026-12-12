import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { untrack } from 'svelte';
import { GithubBranchName } from '@modelboard/shared';
import type {
  GithubDetailResponse,
  GithubDiffFileResponse,
  GithubDiffResponse,
  GithubItemsResponse,
  GithubSummary,
  WorkspaceId,
} from '@modelboard/shared';
import type { GithubGateway } from '../ports/githubGateway.ts';
import { errorMessage } from '../ports/errors.ts';

/** What a window shows for one repo and list of numbers. */
export interface GithubView {
  /** The last answer; kept while a refresh runs or fails. */
  readonly response: GithubItemsResponse | null;
  readonly loading: boolean;
  /** The server could not be reached; `response` may still hold an older answer. */
  readonly networkError: string | null;
}

const EMPTY: GithubView = { response: null, loading: false, networkError: null };

/** One answer loaded on demand: the last one, kept while a reload runs or fails. */
export interface GithubLoadView<R> {
  readonly response: R | null;
  readonly loading: boolean;
  /** The server could not be reached; `response` may still hold an older answer. */
  readonly networkError: string | null;
}

/** The comments, reviews and checks of one issue or PR, loaded when its row asks. */
export type GithubDetailView = GithubLoadView<GithubDetailResponse>;
/** A pull request's changed files, loaded when its row shows Files. */
export type GithubDiffView = GithubLoadView<GithubDiffResponse>;
/** One changed file's diff, loaded when it is opened. */
export type GithubDiffFileView = GithubLoadView<GithubDiffFileResponse>;

/** A pull request's files and diffs for one window: what the Files tab reads and asks for. */
export interface GithubDiffAccess {
  diff(number: number): GithubDiffView;
  file(number: number, path: string): GithubDiffFileView;
  /** Loads again once `headSha` from the list changes. */
  loadDiff(number: number, base: string | null, headSha: string | null): void;
  loadFile(number: number, path: string, base: string | null, headSha: string | null): void;
}

/** One item's AI summary as the window shows it. */
export interface GithubSummaryState {
  /** The stored one, or the one just written; null when there is none. */
  readonly summary: GithubSummary | null;
  /** A summary is being written. */
  readonly writing: boolean;
  /** Why the last attempt to write one failed. */
  readonly error: string | null;
}

const NO_SUMMARY: GithubSummaryState = { summary: null, writing: false, error: null };

/** The AI summaries of one window's items. */
export interface GithubSummaryAccess {
  state(number: number): GithubSummaryState;
  /** Writes one when there is none or it is out of date; `refresh` always writes one. */
  summarize(number: number, refresh: boolean): void;
}

interface LoadEntry<R> {
  readonly view: GithubLoadView<R>;
  /** What the last request was made for (the list's `updatedAt` or head commit). */
  readonly version: string | null;
  /** The last request: an older answer that arrives late is dropped. */
  readonly request: number;
}

/** Answers per key, the `kept` most recently asked. */
class Loads<R extends { ok: boolean }> {
  readonly #entries = new SvelteMap<string, LoadEntry<R>>();
  readonly #kept: number;
  #seq = 0;

  constructor(kept: number) {
    this.#kept = kept;
  }

  view(key: string): GithubLoadView<R> {
    return this.#entries.get(key)?.view ?? { response: null, loading: false, networkError: null };
  }

  /**
   * Loads unless loaded or loading for the same `version`: a changed item loads again, and a
   * failed load is tried again.
   */
  async load(key: string, version: string | null, fetch: () => Promise<R>): Promise<void> {
    // Callers run this inside effects: reading state here must not make them depend on it.
    const before = untrack(() => this.#entries.get(key));
    const current =
      before?.version === version &&
      (before.view.loading || (before.view.response?.ok === true && !before.view.networkError));
    if (current) return;
    const request = ++this.#seq;
    const view = before?.view ?? { response: null, loading: false, networkError: null };
    this.#put(key, { view: { ...view, loading: true }, version, request });
    let next: GithubLoadView<R>;
    try {
      next = { response: await fetch(), loading: false, networkError: null };
    } catch (error) {
      next = { ...view, loading: false, networkError: errorMessage(error) };
    }
    if (untrack(() => this.#entries.get(key)?.request) !== request) return;
    this.#put(key, { view: next, version, request });
  }

  #put(key: string, entry: LoadEntry<R>): void {
    // Runs inside callers' effects too; see `load`.
    untrack(() => {
      this.#entries.delete(key);
      this.#entries.set(key, entry);
      for (const old of this.#entries.keys()) {
        if (this.#entries.size <= this.#kept) break;
        this.#entries.delete(old);
      }
    });
  }
}

/** Details, file lists and file diffs kept at once; the least recently asked go first. */
const KEPT = 20;

const keyOf = (workspaceId: WorkspaceId, repo: string, numbers: readonly number[]): string =>
  `${workspaceId}/${repo.toLowerCase()}#${numbers.join(',')}`;

/** Latest GitHub answers per repo and numbers, shared by every window that shows them. */
export class GithubStore {
  readonly #gateway: GithubGateway;
  #views = $state<Record<string, GithubView>>({});
  readonly #inFlight = new SvelteSet<string>();
  readonly #details = new Loads<GithubDetailResponse>(KEPT);
  readonly #diffs = new Loads<GithubDiffResponse>(KEPT);
  readonly #diffFiles = new Loads<GithubDiffFileResponse>(KEPT);
  /** Per item (`keyOf` one number); a window holds at most `GITHUB_ITEMS_MAX`. */
  readonly #summaries = new SvelteMap<string, GithubSummaryState>();

  constructor(gateway: GithubGateway) {
    this.#gateway = gateway;
  }

  view(workspaceId: WorkspaceId, repo: string, numbers: readonly number[]): GithubView {
    return this.#views[keyOf(workspaceId, repo, numbers)] ?? EMPTY;
  }

  async refresh(workspaceId: WorkspaceId, repo: string, numbers: readonly number[]): Promise<void> {
    const key = keyOf(workspaceId, repo, numbers);
    // Callers run this inside effects: reading state here must not make them depend on it.
    const before = untrack(() => {
      if (this.#inFlight.has(key)) return null;
      this.#inFlight.add(key);
      return this.#views[key] ?? EMPTY;
    });
    if (before === null) return;
    this.#views[key] = { ...before, loading: true };
    try {
      const response = await this.#gateway.items(workspaceId, repo, numbers);
      this.#views[key] = { response, loading: false, networkError: null };
      if (response.ok) void this.#loadSummaries(workspaceId, repo, numbers);
    } catch (error) {
      this.#views[key] = { ...before, loading: false, networkError: errorMessage(error) };
    } finally {
      this.#inFlight.delete(key);
    }
  }

  detail(workspaceId: WorkspaceId, repo: string, number: number): GithubDetailView {
    return this.#details.view(keyOf(workspaceId, repo, [number]));
  }

  /** Loads the detail, again once the item's `updatedAt` in the list changes. */
  async loadDetail(
    workspaceId: WorkspaceId,
    repo: string,
    number: number,
    updatedAt: string | null,
  ): Promise<void> {
    await this.#details.load(keyOf(workspaceId, repo, [number]), updatedAt, () =>
      this.#gateway.detail(workspaceId, repo, number),
    );
  }

  /** Stored summaries only, with each list refresh: rows show them; no model runs. */
  async #loadSummaries(
    workspaceId: WorkspaceId,
    repo: string,
    numbers: readonly number[],
  ): Promise<void> {
    let response;
    try {
      response = await this.#gateway.summaries(workspaceId, repo, numbers);
    } catch {
      return;
    }
    if (!response.ok) return;
    for (const { number, summary } of response.summaries) {
      const key = keyOf(workspaceId, repo, [number]);
      const before = this.#summaries.get(key) ?? NO_SUMMARY;
      // A summary written while this read ran is newer than what it read.
      if (before.summary && before.summary.createdAt > summary.createdAt) continue;
      this.#summaries.set(key, { ...before, summary });
    }
  }

  summaryAccess(workspaceId: WorkspaceId, repo: string): GithubSummaryAccess {
    return {
      state: (number) => this.#summaries.get(keyOf(workspaceId, repo, [number])) ?? NO_SUMMARY,
      summarize: (number, refresh) => {
        void this.#summarize(workspaceId, repo, number, refresh);
      },
    };
  }

  async #summarize(
    workspaceId: WorkspaceId,
    repo: string,
    number: number,
    refresh: boolean,
  ): Promise<void> {
    const key = keyOf(workspaceId, repo, [number]);
    const before = this.#summaries.get(key) ?? NO_SUMMARY;
    if (before.writing) return;
    this.#summaries.set(key, { ...before, writing: true, error: null });
    let outcome: Pick<GithubSummaryState, 'summary' | 'error'>;
    try {
      const response = await this.#gateway.summarize(workspaceId, {
        repo,
        number,
        ...(refresh && { refresh }),
      });
      outcome = response.ok
        ? { summary: response.summary, error: null }
        : { summary: null, error: response.message };
    } catch (error) {
      outcome = { summary: null, error: errorMessage(error) };
    }
    // A list read may have brought a stored summary meanwhile; a failure keeps it.
    const current = this.#summaries.get(key) ?? before;
    this.#summaries.set(key, {
      summary: outcome.summary ?? current.summary,
      writing: false,
      error: outcome.error,
    });
  }

  /** The Files tab's reads for the pull requests of one repository. */
  diffAccess(workspaceId: WorkspaceId, repo: string): GithubDiffAccess {
    const fileKey = (number: number, path: string) =>
      `${keyOf(workspaceId, repo, [number])}\0${path}`;
    // A base the server would refuse goes as none: the server then uses the default branch.
    const baseOf = (base: string | null) =>
      base !== null && GithubBranchName.safeParse(base).success ? base : null;
    return {
      diff: (number) => this.#diffs.view(keyOf(workspaceId, repo, [number])),
      file: (number, path) => this.#diffFiles.view(fileKey(number, path)),
      loadDiff: (number, base, headSha) => {
        void this.#diffs.load(keyOf(workspaceId, repo, [number]), headSha, () =>
          this.#gateway.diff(workspaceId, repo, number, baseOf(base)),
        );
      },
      loadFile: (number, path, base, headSha) => {
        void this.#diffFiles.load(fileKey(number, path), headSha, () =>
          this.#gateway.diffFile(workspaceId, repo, number, baseOf(base), path),
        );
      },
    };
  }
}
