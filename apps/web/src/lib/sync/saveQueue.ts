import type { BoardId, ItemId } from '@modelboard/shared';
import type { CreateNoteInput, UpdateNotePatch } from '../core/note.ts';
import type { BoardGateway } from '../ports/boardGateway.ts';
import { errorMessage, isRetryable } from '../ports/errors.ts';

/**
 * A write waiting to reach the server. Each op belongs to one entity; ops for the same entity
 * run strictly in order, ops for different entities run independently.
 */
export type SaveOp =
  | {
      readonly kind: 'createNote';
      readonly noteId: ItemId;
      readonly boardId: BoardId;
      readonly input: CreateNoteInput;
    }
  | { readonly kind: 'updateNote'; readonly noteId: ItemId; readonly patch: UpdateNotePatch }
  | { readonly kind: 'deleteNote'; readonly noteId: ItemId };

export type SyncState = 'idle' | 'saving' | 'retrying' | 'error';

export interface SyncStatus {
  readonly state: SyncState;
  /** Ops queued or in flight. */
  readonly pending: number;
  /** Message of the last permanent failure; cleared by the next successful write. */
  readonly lastError: string | null;
}

/** Schedules `fn` after `ms` and returns a function that cancels it. */
export type Schedule = (fn: () => void, ms: number) => () => void;

export interface SaveQueueOptions {
  readonly gateway: BoardGateway;
  readonly schedule?: Schedule;
  readonly random?: () => number;
  readonly baseRetryMs?: number;
  readonly maxRetryMs?: number;
  readonly onPermanentFailure?: (op: SaveOp, error: unknown) => void;
}

export interface EnqueueOptions {
  /**
   * Wait this long for more edits before sending (restarted by every enqueue on the entity).
   * 0 sends as soon as earlier ops for the entity have finished.
   */
  readonly debounceMs?: number;
}

export const TEXT_DEBOUNCE_MS = 400;

interface Lane {
  /** Ops not yet sent, oldest first. */
  pending: SaveOp[];
  inFlight: SaveOp | null;
  waiting: 'none' | 'debounce' | 'backoff';
  cancelTimer: (() => void) | null;
  failures: number;
  /** Some request for this entity has left the client, so the server may know about it. */
  sent: boolean;
}

const defaultSchedule: Schedule = (fn, ms) => {
  const handle = setTimeout(fn, ms);
  return () => {
    clearTimeout(handle);
  };
};

const entityKey = (op: SaveOp): string => `note:${op.noteId}`;

/** Folds `next` into `prev` when one request can carry both; PATCH carries absolute values. */
export const coalesce = (prev: SaveOp, next: SaveOp): SaveOp | null => {
  if (next.kind !== 'updateNote') return null;
  if (prev.kind === 'createNote') {
    const { x = prev.input.x, y = prev.input.y, ...rest } = next.patch;
    return { ...prev, input: { ...prev.input, ...rest, x, y } };
  }
  if (prev.kind === 'updateNote') return { ...prev, patch: { ...prev.patch, ...next.patch } };
  return null;
};

/**
 * Ordered, coalescing, retrying write queue between optimistic local state and the gateway.
 *
 * - Per entity, an op is sent only after the previous one settled, so a note's PATCH never
 *   overtakes its POST.
 * - Consecutive unsent updates merge into one request (and into an unsent create).
 * - Deleting an entity the server has never heard of cancels its queue without a request.
 * - Retryable failures retry the same op with exponential backoff and jitter; permanent
 *   failures drop the op, report it, and let the entity's later ops continue.
 */
export class SaveQueue {
  readonly #gateway: BoardGateway;
  readonly #schedule: Schedule;
  readonly #random: () => number;
  readonly #baseRetryMs: number;
  readonly #maxRetryMs: number;
  readonly #onPermanentFailure: ((op: SaveOp, error: unknown) => void) | undefined;
  readonly #lanes = new Map<string, Lane>();
  readonly #listeners = new Set<(status: SyncStatus) => void>();
  #lastError: string | null = null;

  constructor(options: SaveQueueOptions) {
    this.#gateway = options.gateway;
    this.#schedule = options.schedule ?? defaultSchedule;
    this.#random = options.random ?? Math.random;
    this.#baseRetryMs = options.baseRetryMs ?? 500;
    this.#maxRetryMs = options.maxRetryMs ?? 30_000;
    this.#onPermanentFailure = options.onPermanentFailure;
  }

  enqueue(op: SaveOp, options: EnqueueOptions = {}): void {
    const key = entityKey(op);
    const lane = this.#lane(key);

    if (op.kind === 'deleteNote') {
      const neverSent = !lane.sent && lane.pending.some((p) => p.kind === 'createNote');
      lane.pending = neverSent ? [] : [op];
    } else {
      const last = lane.pending.at(-1);
      const merged = last ? coalesce(last, op) : null;
      if (merged) lane.pending[lane.pending.length - 1] = merged;
      else lane.pending.push(op);
    }

    const debounceMs = options.debounceMs ?? 0;
    if (lane.waiting === 'backoff') {
      // The retry timer sends whatever is queued.
    } else if (debounceMs > 0) {
      this.#wait(lane, 'debounce', debounceMs, key);
    } else {
      this.#stopWaiting(lane);
      this.#pump(key, lane);
    }
    this.#emit();
  }

  /** Sends debounced ops for `noteId` now (on blur or drag end). */
  flush(noteId: ItemId): void {
    const key = `note:${noteId}`;
    const lane = this.#lanes.get(key);
    if (lane?.waiting !== 'debounce') return;
    this.#stopWaiting(lane);
    this.#pump(key, lane);
  }

  /** Sends every debounced op now (e.g. when the page is hidden). Backoffs keep their timers. */
  flushAll(): void {
    for (const [key, lane] of this.#lanes) {
      if (lane.waiting !== 'debounce') continue;
      this.#stopWaiting(lane);
      this.#pump(key, lane);
    }
  }

  get status(): SyncStatus {
    let pending = 0;
    let retrying = false;
    for (const lane of this.#lanes.values()) {
      pending += lane.pending.length + (lane.inFlight ? 1 : 0);
      if (lane.waiting === 'backoff') retrying = true;
    }
    const state: SyncState = retrying
      ? 'retrying'
      : pending > 0
        ? 'saving'
        : this.#lastError !== null
          ? 'error'
          : 'idle';
    return { state, pending, lastError: this.#lastError };
  }

  /** Calls `listener` now and on every status change; returns an unsubscribe function. */
  subscribe(listener: (status: SyncStatus) => void): () => void {
    this.#listeners.add(listener);
    listener(this.status);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  dispose(): void {
    for (const lane of this.#lanes.values()) lane.cancelTimer?.();
    this.#lanes.clear();
    this.#listeners.clear();
  }

  #lane(key: string): Lane {
    let lane = this.#lanes.get(key);
    if (!lane) {
      lane = {
        pending: [],
        inFlight: null,
        waiting: 'none',
        cancelTimer: null,
        failures: 0,
        sent: false,
      };
      this.#lanes.set(key, lane);
    }
    return lane;
  }

  #wait(lane: Lane, reason: 'debounce' | 'backoff', ms: number, key: string): void {
    lane.cancelTimer?.();
    lane.waiting = reason;
    lane.cancelTimer = this.#schedule(() => {
      lane.cancelTimer = null;
      lane.waiting = 'none';
      this.#pump(key, lane);
      this.#emit();
    }, ms);
  }

  #stopWaiting(lane: Lane): void {
    lane.cancelTimer?.();
    lane.cancelTimer = null;
    lane.waiting = 'none';
  }

  #pump(key: string, lane: Lane): void {
    if (lane.inFlight || lane.waiting !== 'none') return;
    const op = lane.pending.shift();
    if (!op) {
      this.#lanes.delete(key);
      return;
    }
    lane.inFlight = op;
    lane.sent = true;
    this.#execute(op).then(
      () => {
        lane.inFlight = null;
        lane.failures = 0;
        this.#lastError = null;
        this.#pump(key, lane);
        this.#emit();
      },
      (error: unknown) => {
        lane.inFlight = null;
        if (isRetryable(error)) {
          lane.failures += 1;
          const next = lane.pending[0];
          const merged = next ? coalesce(op, next) : null;
          if (merged) lane.pending[0] = merged;
          else lane.pending.unshift(op);
          this.#wait(lane, 'backoff', this.#retryDelay(lane.failures), key);
        } else {
          lane.failures = 0;
          this.#lastError = errorMessage(error);
          this.#onPermanentFailure?.(op, error);
          this.#pump(key, lane);
        }
        this.#emit();
      },
    );
  }

  #retryDelay(failures: number): number {
    const ceiling = Math.min(this.#maxRetryMs, this.#baseRetryMs * 2 ** (failures - 1));
    // Equal jitter: at least half the ceiling, so retries still back off.
    return ceiling / 2 + this.#random() * (ceiling / 2);
  }

  async #execute(op: SaveOp): Promise<void> {
    switch (op.kind) {
      case 'createNote':
        await this.#gateway.createNote(op.boardId, op.input);
        return;
      case 'updateNote':
        await this.#gateway.updateNote(op.noteId, op.patch);
        return;
      case 'deleteNote':
        await this.#gateway.deleteNote(op.noteId);
        return;
    }
  }

  #emit(): void {
    const status = this.status;
    for (const listener of this.#listeners) listener(status);
  }
}
