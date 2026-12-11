import { SvelteSet } from 'svelte/reactivity';
import { untrack } from 'svelte';
import type { GithubItemsResponse, WorkspaceId } from '@modelboard/shared';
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

const keyOf = (workspaceId: WorkspaceId, repo: string, numbers: readonly number[]): string =>
  `${workspaceId}/${repo.toLowerCase()}#${numbers.join(',')}`;

/** Latest GitHub answers per repo and numbers, shared by every window that shows them. */
export class GithubStore {
  readonly #gateway: GithubGateway;
  #views = $state<Record<string, GithubView>>({});
  readonly #inFlight = new SvelteSet<string>();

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
}
