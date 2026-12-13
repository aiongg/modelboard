import { SEARCH_QUERY_MAX } from '@modelboard/shared';
import type { MachineId, ProjectId, SearchHit } from '@modelboard/shared';
import { interleaveHits } from '../core/searchResults.ts';
import type { SearchGateway } from '../ports/searchGateway.ts';

export const SEARCH_DEBOUNCE_MS = 200;

export interface SearchStoreOptions {
  /** The instances to ask, this one (null) first; offline ones left out. */
  readonly machines: () => readonly (MachineId | null)[];
  readonly debounceMs?: number;
}

/**
 * The side nav's server search. `set` takes the query as typed; the request goes out after
 * `debounceMs` without typing, and an older request is dropped when a newer one starts. Hits
 * from several machines are interleaved by rank; a machine that fails adds none.
 */
export class SearchStore {
  /** Hits for `shownQuery`, best first. */
  hits = $state.raw<readonly SearchHit[]>([]);
  /** A request is out or waiting for the typing to pause. */
  pending = $state(false);

  readonly #gateway: SearchGateway;
  readonly #machines: () => readonly (MachineId | null)[];
  readonly #debounceMs: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #controller: AbortController | null = null;
  #sent: string | null = null;

  constructor(gateway: SearchGateway, options: SearchStoreOptions) {
    this.#gateway = gateway;
    this.#machines = options.machines;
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
    const asked = this.#machines().map((machine) =>
      this.#gateway
        .search(machine, text, project ?? undefined, controller.signal)
        .catch((): SearchHit[] => []),
    );
    void Promise.all(asked).then((groups) => {
      if (controller.signal.aborted) return;
      this.hits = interleaveHits(groups);
      this.pending = false;
    });
  }

  dispose(): void {
    this.#cancel();
  }
}
