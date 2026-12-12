import type { Board, BoardSnapshotResponse, WorkspaceId } from '@modelboard/shared';
import { missingIds } from '../core/fieldSet.ts';
import type { BoardGateway } from '../ports/boardGateway.ts';
import { errorMessage } from '../ports/errors.ts';
import type { AgentsStore } from './agentsStore.svelte.ts';
import type { BoardItems } from './boardItems.svelte.ts';

export type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'failed'; readonly message: string };

interface BoardSyncDeps {
  readonly workspaceId: WorkspaceId;
  readonly gateway: BoardGateway;
  readonly agents: AgentsStore;
  readonly items: BoardItems;
  /** Shows the pickups of `board` the server has not confirmed yet. */
  readonly restorePickups: (board: Board) => void;
}

/** Fetches a board's snapshot and merges it into the local items, and tracks whether it is live. */
export class BoardSync {
  loadState = $state<LoadState>({ kind: 'loading' });
  /**
   * Its event stream is open and a snapshot fetched since then has arrived, so its agents are
   * current. A board cached from an earlier visit is not live until then.
   */
  live = $state(false);

  readonly #deps: BoardSyncDeps;
  #loading: Promise<void> | null = null;
  #reloadQueued = false;
  /** Counts stream openings; a snapshot makes the board live if fetched after the last one. */
  #streamGeneration = 0;
  #streaming = false;

  constructor(deps: BoardSyncDeps) {
    this.#deps = deps;
  }

  /**
   * Fetches the snapshot. A call while a fetch runs fetches once more after it, because the
   * running one may have read the server before the change that prompted the call.
   */
  load(): Promise<void> {
    if (this.#loading) {
      this.#reloadQueued = true;
      return this.#loading;
    }
    const run = this.#fetch().finally(() => {
      this.#loading = null;
      if (this.#reloadQueued) {
        this.#reloadQueued = false;
        void this.load();
      }
    });
    this.#loading = run;
    return run;
  }

  /** Its event stream (re)opened: fetches the snapshot, after which the board is live. */
  streamOpened(): void {
    this.#streamGeneration += 1;
    this.#streaming = true;
    void this.load();
  }

  /** Its event stream was closed: what it shows may fall behind. */
  streamClosed(): void {
    this.#streaming = false;
    this.live = false;
  }

  /** Loads the board the first time it is shown; later visits show the cached copy. */
  ensureLoaded(): void {
    if (!this.#deps.items.board && !this.#loading) void this.load();
  }

  async #fetch(): Promise<void> {
    const { items } = this.#deps;
    if (!items.board) this.loadState = { kind: 'loading' };
    const generation = this.#streamGeneration;
    try {
      this.#applySnapshot(await this.#deps.gateway.getSnapshot(this.#deps.workspaceId));
      this.loadState = { kind: 'ready' };
      if (this.#streaming && generation === this.#streamGeneration) this.live = true;
    } catch (error) {
      // A cached board stays usable; only a board never loaded shows the failure.
      if (!items.board) this.loadState = { kind: 'failed', message: errorMessage(error) };
      else console.warn('Board refresh failed', error);
    }
  }

  #applySnapshot(snapshot: BoardSnapshotResponse): void {
    const { items, agents } = this.#deps;
    items.board = snapshot.board;
    for (const id of missingIds(items.items.keys(), snapshot.items)) items.applyRemoteDelete(id);
    for (const item of snapshot.items) items.applyRemoteItem(item);
    for (const agent of snapshot.agents) agents.upsert(agent);
    this.#deps.restorePickups(snapshot.board);
  }
}
