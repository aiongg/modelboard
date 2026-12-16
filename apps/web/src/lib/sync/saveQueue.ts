import type {
  Agent,
  AgentId,
  BoardId,
  CreateAgentInput,
  CreateBoardItemInput,
  ForkAgentInput,
  ItemId,
  PickUpAgentInput,
  RewindAgentInput,
  UpdateBoardItemPatch,
  ProjectId,
} from '@modelboard/shared';
import { definedFields } from '../core/objects.ts';
import type { PickedUpFrom } from '../core/transcript.ts';
import type { BoardGateway } from '../ports/boardGateway.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { errorMessage, isRetryable } from '../ports/errors.ts';

/**
 * A write waiting to reach the server. Each op belongs to one board item or one new agent (its
 * lane, `laneOf`); ops in the same lane run strictly in order, ops in different lanes run
 * independently.
 */
export type SaveOp =
  | {
      readonly kind: 'createItem';
      readonly itemId: ItemId;
      readonly boardId: BoardId;
      readonly input: CreateBoardItemInput;
    }
  | {
      readonly kind: 'createAgent';
      readonly projectId: ProjectId;
      readonly input: CreateAgentInput;
    }
  | {
      /**
       * Creates the agent, waiting on the pickup. An earlier release saved ops that also send a
       * first message (`input.messageId`), shown with `pickedUpFrom`.
       */
      readonly kind: 'pickUpAgent';
      readonly projectId: ProjectId;
      readonly fromAgentId: AgentId;
      readonly input: PickUpAgentInput;
      /** The new agent as shown until the server has it, also after a reload. */
      readonly agent: Agent;
      readonly pickedUpFrom?: PickedUpFrom;
    }
  | {
      /** Creates the agent as a fork of `fromAgentId`, holding its conversation. */
      readonly kind: 'forkAgent';
      readonly projectId: ProjectId;
      readonly fromAgentId: AgentId;
      readonly input: ForkAgentInput;
      /** The new agent as shown until the server has it, also after a reload. */
      readonly agent: Agent;
    }
  | {
      /** Drops the owner's message `input.entryId` and everything after it from the chat. */
      readonly kind: 'rewindAgent';
      readonly agentId: AgentId;
      readonly input: RewindAgentInput;
      /** The message's `seq`: the chat hides entries from it on until the server answers. */
      readonly fromSeq: number;
    }
  | { readonly kind: 'updateItem'; readonly itemId: ItemId; readonly patch: UpdateBoardItemPatch }
  | { readonly kind: 'deleteItem'; readonly itemId: ItemId };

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
  /** Hears of each op the server took. */
  readonly onSaved?: (op: SaveOp) => void;
  /** Keeps unfinished ops (by item id) across reloads; the constructor sends what it holds. */
  readonly journal?: KeyedStorage<SaveOp[]>;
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

/** The lane of the op: the item it writes, the agent it creates, or the agent it rewinds. */
export const laneOf = (op: SaveOp): string => {
  switch (op.kind) {
    case 'createAgent':
    case 'pickUpAgent':
    case 'forkAgent':
      return op.input.agentId;
    case 'rewindAgent':
      return op.agentId;
    case 'createItem':
    case 'updateItem':
    case 'deleteItem':
      return op.itemId;
  }
};

/** Folds `next` into `prev` when one request can carry both; PATCH carries absolute values. */
export const coalesce = (prev: SaveOp, next: SaveOp): SaveOp | null => {
  if (next.kind !== 'updateItem') return null;
  const { data, ...rest } = next.patch;
  const fields = definedFields(rest);
  switch (prev.kind) {
    case 'createItem': {
      // The patch is for the item being created, so `data` holds fields of its kind.
      const input = {
        ...prev.input,
        ...fields,
        data: { ...prev.input.data, ...data },
      } as CreateBoardItemInput;
      return { ...prev, input };
    }
    case 'updateItem': {
      const mergedData = prev.patch.data || data ? { ...prev.patch.data, ...data } : undefined;
      return {
        ...prev,
        patch: { ...prev.patch, ...fields, ...(mergedData && { data: mergedData }) },
      };
    }
    case 'createAgent':
    case 'pickUpAgent':
    case 'forkAgent':
    case 'rewindAgent':
    case 'deleteItem':
      return null;
  }
};

/**
 * Ordered, coalescing, retrying write queue between optimistic local state and the gateway.
 *
 * - Per entity, an op is sent only after the previous one settled, so an item's PATCH never
 *   overtakes its POST.
 * - Consecutive unsent updates merge into one request (and into an unsent create).
 * - Deleting an item the server has never heard of cancels its queue without a request.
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
  readonly #onSaved: ((op: SaveOp) => void) | undefined;
  readonly #journal: KeyedStorage<SaveOp[]> | undefined;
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
    this.#onSaved = options.onSaved;
    this.#journal = options.journal;
    for (const [key, ops] of this.#journal?.loadAll() ?? []) {
      const lane = this.#lane(key);
      lane.pending = ops;
      // The previous page may have sent some of these, so the server may know the item.
      lane.sent = true;
      this.#pump(key, lane);
      // A lane that loaded empty (all its ops were dropped on load) must leave the journal.
      this.#persist(key);
    }
  }

  enqueue(op: SaveOp, options: EnqueueOptions = {}): void {
    const key = laneOf(op);
    const lane = this.#lane(key);

    if (op.kind === 'deleteItem') {
      const neverSent = !lane.sent && lane.pending.some((p) => p.kind === 'createItem');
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
    this.#persist(key);
    this.#emit();
  }

  /** Sends debounced ops for `itemId` now (on blur or drag end). */
  flush(itemId: ItemId): void {
    const key = itemId;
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

  /** Retries now every write that is backing off (the connection is back). */
  retryNow(): void {
    for (const [key, lane] of this.#lanes) {
      if (lane.waiting !== 'backoff') continue;
      this.#stopWaiting(lane);
      this.#pump(key, lane);
    }
    this.#emit();
  }

  /** Every op not yet settled, oldest first per item. */
  pendingOps(): SaveOp[] {
    return [...this.#lanes.values()].flatMap((lane) => [
      ...(lane.inFlight ? [lane.inFlight] : []),
      ...lane.pending,
    ]);
  }

  /** True while a write for the item is queued, waiting or in flight. */
  isPending(itemId: ItemId): boolean {
    return this.#lanes.has(itemId);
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
        this.#onSaved?.(op);
        this.#pump(key, lane);
        this.#persist(key);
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
        this.#persist(key);
        this.#emit();
      },
    );
  }

  #persist(key: string): void {
    const lane = this.#lanes.get(key);
    const ops = lane ? [...(lane.inFlight ? [lane.inFlight] : []), ...lane.pending] : [];
    if (ops.length > 0) this.#journal?.save(key, ops);
    else this.#journal?.remove(key);
  }

  #retryDelay(failures: number): number {
    const ceiling = Math.min(this.#maxRetryMs, this.#baseRetryMs * 2 ** (failures - 1));
    // Equal jitter: at least half the ceiling, so retries still back off.
    return ceiling / 2 + this.#random() * (ceiling / 2);
  }

  async #execute(op: SaveOp): Promise<void> {
    switch (op.kind) {
      case 'createItem':
        await this.#gateway.createItem(op.boardId, op.input);
        return;
      case 'createAgent':
        await this.#gateway.createAgent(op.projectId, op.input);
        return;
      case 'pickUpAgent':
        await this.#gateway.pickUpAgent(op.fromAgentId, op.input);
        return;
      case 'forkAgent':
        await this.#gateway.forkAgent(op.fromAgentId, op.input);
        return;
      case 'rewindAgent':
        await this.#gateway.rewindAgent(op.agentId, op.input);
        return;
      case 'updateItem':
        await this.#gateway.updateItem(op.itemId, op.patch);
        return;
      case 'deleteItem':
        await this.#gateway.deleteItem(op.itemId);
        return;
    }
  }

  #emit(): void {
    const status = this.status;
    for (const listener of this.#listeners) listener(status);
  }
}
