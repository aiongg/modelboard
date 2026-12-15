import { SEARCH_QUERY_MAX } from '@modelboard/shared';
import type { ProjectId, SearchHit } from '@modelboard/shared';
import { passagesOf, type PassageHit } from '../core/searchResults.ts';
import type { HistoryGateway } from '../ports/historyGateway.ts';
import type { SearchGateway } from '../ports/searchGateway.ts';

export const SEARCH_DEBOUNCE_MS = 200;
/** Conversations asked for; each shows its best passage. */
const PASSAGE_LIMIT = 8;

export interface SearchStoreOptions {
  readonly debounceMs?: number;
}

/**
 * The side nav's server search. `set` takes the query as typed; the request goes out after
 * `debounceMs` without typing, and an older request is dropped when a newer one starts. Passages
 * of earlier conversations (keyword and meaning search of the hub's transcript index) are asked
 * separately, since a meaning search can take long, and arrive when they arrive; a failed request
 * adds none.
 */
export class SearchStore {
  /** Hits for `shownQuery`, best first. */
  hits = $state.raw<readonly SearchHit[]>([]);
  /** The best passage of each earlier conversation for `shownQuery`, best first. */
  passages = $state.raw<readonly PassageHit[]>([]);
  /** A request is out or waiting for the typing to pause. */
  pending = $state(false);

  readonly #gateway: SearchGateway;
  readonly #history: HistoryGateway;
  readonly #debounceMs: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #controller: AbortController | null = null;
  #sent: string | null = null;

  constructor(gateway: SearchGateway, history: HistoryGateway, options: SearchStoreOptions = {}) {
    this.#gateway = gateway;
    this.#history = history;
    this.#debounceMs = options.debounceMs ?? SEARCH_DEBOUNCE_MS;
  }

  /** Searches for `query` (in `project`, or every project when null) after a pause in typing. */
  set(query: string, project: ProjectId | null): void {
    const text = query.trim().slice(0, SEARCH_QUERY_MAX);
    const key = JSON.stringify([text, project]);
    if (text === '') {
      this.#cancel();
      this.#sent = null;
      this.hits = [];
      this.passages = [];
      this.pending = false;
      return;
    }
    if (key === this.#sent) return;
    this.#sent = key;
    this.pending = true;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#send(text, project);
    }, this.#debounceMs);
  }

  #cancel(): void {
    clearTimeout(this.#timer);
    this.#controller?.abort();
    this.#controller = null;
  }

  #send(text: string, project: ProjectId | null): void {
    this.#controller?.abort();
    const controller = new AbortController();
    this.#controller = controller;
    const asked = this.#gateway
      .search(text, project ?? undefined, controller.signal)
      .catch((): SearchHit[] => []);
    const askedHistory = this.#history
      .search(
        null,
        { q: text, mode: 'hybrid', scope: 'main', limit: PASSAGE_LIMIT },
        controller.signal,
      )
      .then((response) => passagesOf(null, response.conversations))
      .catch((): PassageHit[] => []);
    let waiting = 2;
    const done = () => {
      waiting -= 1;
      if (waiting === 0) this.pending = false;
    };
    void asked.then((hits) => {
      if (controller.signal.aborted) return;
      this.hits = hits;
      done();
    });
    void askedHistory.then((found) => {
      if (controller.signal.aborted) return;
      this.passages = found;
      done();
    });
  }

  dispose(): void {
    this.#cancel();
  }
}
