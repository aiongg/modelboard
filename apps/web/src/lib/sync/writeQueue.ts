import { reconnectDelay } from '../core/backoff.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { isRetryable } from '../ports/errors.ts';
import type { Schedule } from './saveQueue.ts';

/** A write as stored: its place in the queue and the op. */
export interface QueuedWrite<Op> {
  readonly seq: number;
  readonly op: Op;
}

export interface WriteQueueOptions<Op> {
  /** Ops of one lane run strictly in order; lanes run independently. */
  readonly lane: (op: Op) => string;
  /** Sends one op; must be safe to repeat. Rejects with `GatewayError`. */
  readonly send: (op: Op) => Promise<void>;
  /** Keeps unsent ops across reloads; `start` sends what it holds. */
  readonly journal: KeyedStorage<QueuedWrite<Op>>;
  /** The op will never succeed; it has left the queue. */
  readonly onFailed?: (op: Op, error: unknown) => void;
  /** Whether a failed op stays queued; `failures` counts this one. Defaults to `isRetryable`. */
  readonly shouldRetry?: (op: Op, error: unknown, failures: number) => boolean;
  readonly schedule?: Schedule;
}

const defaultSchedule: Schedule = (fn, ms) => {
  const handle = setTimeout(fn, ms);
  return () => {
    clearTimeout(handle);
  };
};

/**
 * Ordered, retrying, persisted writes. Each op stays queued (and listed by `pending`) until the
 * server took it or refused it for good, so stores can show it over the server's state.
 */
export class WriteQueue<Op> {
  readonly #options: WriteQueueOptions<Op>;
  readonly #schedule: Schedule;
  /** Key → write, in seq order per lane. */
  readonly #writes = new Map<string, QueuedWrite<Op>>();
  readonly #busy = new Set<string>();
  readonly #failures = new Map<string, number>();
  readonly #timers = new Map<string, () => void>();
  readonly #listeners = new Set<() => void>();
  #seq = 0;
  #disposed = false;

  constructor(options: WriteQueueOptions<Op>) {
    this.#options = options;
    this.#schedule = options.schedule ?? defaultSchedule;
    const saved = options.journal.loadAll().sort(([, a], [, b]) => a.seq - b.seq);
    for (const [key, write] of saved) {
      this.#writes.set(key, write);
      this.#seq = Math.max(this.#seq, write.seq);
    }
  }

  /** Sends the ops saved by an earlier page; until then they only show as pending. */
  start(): void {
    for (const lane of new Set(this.pending.map((op) => this.#options.lane(op)))) this.#run(lane);
  }

  /** Ops not yet taken by the server, oldest first. */
  get pending(): Op[] {
    return [...this.#writes.values()].sort((a, b) => a.seq - b.seq).map((w) => w.op);
  }

  /** Calls `listener` whenever `pending` changes. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  push(op: Op): void {
    this.#seq += 1;
    const write = { seq: this.#seq, op };
    const key = `${String(Date.now())}-${String(this.#seq)}-${Math.random().toString(36).slice(2, 8)}`;
    this.#writes.set(key, write);
    this.#options.journal.save(key, write);
    this.#changed();
    this.#run(this.#options.lane(op));
  }

  /**
   * Removes the queued ops `match` accepts that are not being sent. A send in flight cannot be
   * taken back; its lane is left alone.
   */
  drop(match: (op: Op) => boolean): void {
    let dropped = false;
    for (const [key, write] of [...this.#writes]) {
      if (this.#busy.has(this.#options.lane(write.op)) || !match(write.op)) continue;
      this.#writes.delete(key);
      this.#options.journal.remove(key);
      dropped = true;
    }
    if (dropped) this.#changed();
  }

  /** Sends waiting retries now, e.g. when the device is back online. */
  retryNow(): void {
    for (const [lane, cancel] of [...this.#timers]) {
      cancel();
      this.#timers.delete(lane);
      this.#run(lane);
    }
  }

  dispose(): void {
    this.#disposed = true;
    for (const cancel of this.#timers.values()) cancel();
    this.#timers.clear();
  }

  #next(lane: string): [string, QueuedWrite<Op>] | undefined {
    let first: [string, QueuedWrite<Op>] | undefined;
    for (const entry of this.#writes) {
      if (this.#options.lane(entry[1].op) !== lane) continue;
      if (!first || entry[1].seq < first[1].seq) first = entry;
    }
    return first;
  }

  #run(lane: string): void {
    if (this.#disposed || this.#busy.has(lane) || this.#timers.has(lane)) return;
    const next = this.#next(lane);
    if (!next) return;
    const [key, write] = next;
    this.#busy.add(lane);
    this.#options.send(write.op).then(
      () => {
        this.#busy.delete(lane);
        this.#failures.delete(lane);
        this.#finish(key);
        this.#run(lane);
      },
      (error: unknown) => {
        this.#busy.delete(lane);
        const failures = (this.#failures.get(lane) ?? 0) + 1;
        const retry = this.#options.shouldRetry ?? ((_op, e) => isRetryable(e));
        if (retry(write.op, error, failures)) {
          this.#failures.set(lane, failures);
          this.#timers.set(
            lane,
            this.#schedule(() => {
              this.#timers.delete(lane);
              this.#run(lane);
            }, reconnectDelay(failures)),
          );
          return;
        }
        this.#failures.delete(lane);
        this.#finish(key);
        this.#options.onFailed?.(write.op, error);
        this.#run(lane);
      },
    );
  }

  #finish(key: string): void {
    this.#writes.delete(key);
    this.#options.journal.remove(key);
    this.#changed();
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}
