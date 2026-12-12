import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { untrack } from 'svelte';
import type { GithubDetailResponse, GithubItemsResponse, WorkspaceId } from '@modelboard/shared';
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

/** The comments, reviews and checks of one issue or PR, loaded when its row asks. */
export interface GithubDetailView {
  /** The last answer; kept while a refresh runs or fails. */
  readonly response: GithubDetailResponse | null;
  readonly loading: boolean;
  readonly networkError: string | null;
}

const EMPTY_DETAIL: GithubDetailView = { response: null, loading: false, networkError: null };

/** Details kept at once; the least recently asked go first. */
const DETAILS_KEPT = 20;

interface DetailEntry {
  readonly view: GithubDetailView;
  /** The list's `updatedAt` the last request was made for. */
  readonly forUpdatedAt: string | null;
  /** The last request: an older answer that arrives late is dropped. */
  readonly request: number;
}

const keyOf = (workspaceId: WorkspaceId, repo: string, numbers: readonly number[]): string =>
  `${workspaceId}/${repo.toLowerCase()}#${numbers.join(',')}`;

/** Latest GitHub answers per repo and numbers, shared by every window that shows them. */
export class GithubStore {
  readonly #gateway: GithubGateway;
  #views = $state<Record<string, GithubView>>({});
  readonly #inFlight = new SvelteSet<string>();
  readonly #details = new SvelteMap<string, DetailEntry>();
  #detailSeq = 0;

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
    } catch (error) {
      this.#views[key] = { ...before, loading: false, networkError: errorMessage(error) };
    } finally {
      this.#inFlight.delete(key);
    }
  }

  detail(workspaceId: WorkspaceId, repo: string, number: number): GithubDetailView {
    return this.#details.get(keyOf(workspaceId, repo, [number]))?.view ?? EMPTY_DETAIL;
  }

  /**
   * Loads the detail unless it is loaded or loading for the same `updatedAt` from the list: an
   * item GitHub changed since loads again, and a failed load is tried again.
   */
  async loadDetail(
    workspaceId: WorkspaceId,
    repo: string,
    number: number,
    updatedAt: string | null,
  ): Promise<void> {
    const key = keyOf(workspaceId, repo, [number]);
    // Callers run this inside effects: reading state here must not make them depend on it.
    const before = untrack(() => this.#details.get(key));
    const current =
      before?.forUpdatedAt === updatedAt &&
      (before.view.loading || (before.view.response?.ok === true && !before.view.networkError));
    if (current) return;
    const request = ++this.#detailSeq;
    const view = before?.view ?? EMPTY_DETAIL;
    this.#putDetail(key, { view: { ...view, loading: true }, forUpdatedAt: updatedAt, request });
    let next: GithubDetailView;
    try {
      const response = await this.#gateway.detail(workspaceId, repo, number);
      next = { response, loading: false, networkError: null };
    } catch (error) {
      next = { ...view, loading: false, networkError: errorMessage(error) };
    }
    if (untrack(() => this.#details.get(key)?.request) !== request) return;
    this.#putDetail(key, { view: next, forUpdatedAt: updatedAt, request });
  }

  #putDetail(key: string, entry: DetailEntry): void {
    // Runs inside callers' effects too; see `loadDetail`.
    untrack(() => {
      this.#details.delete(key);
      this.#details.set(key, entry);
      for (const old of this.#details.keys()) {
        if (this.#details.size <= DETAILS_KEPT) break;
        this.#details.delete(old);
      }
    });
  }
}
