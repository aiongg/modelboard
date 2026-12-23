import type { ProjectEvent } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { RealtimeHub } from './realtime-hub.ts';

/** How long after a change the feed reads again, so a burst of events costs one query. */
export const SNAPSHOT_DELAY_MS = 1_000;

/** A failed read is tried again after this many delays, while anyone listens. */
const RETRY_DELAYS = 5;

interface Subscriber<S> {
  send: (snapshot: S) => void;
  end: () => void;
  /** JSON of the last snapshot sent, so unchanged reads send nothing. */
  sent: string | null;
}

export interface SnapshotFeedOptions<S> {
  readonly load: () => Promise<S>;
  /** Events that can change the snapshot. */
  readonly touches: (event: ProjectEvent) => boolean;
  readonly delayMs?: number | undefined;
  /** Read again this often without an event, for what no event tells; absent: never. */
  readonly refreshMs?: number | undefined;
}

/**
 * A snapshot across every project. Each subscriber gets it whole on connect and again whenever it
 * changed. Reads run one at a time and only while someone listens; a change during a read reads
 * again after it, so the last one sent is current, and a failed read is retried.
 */
export class SnapshotFeed<S> {
  readonly #hub: RealtimeHub;
  readonly #o: SnapshotFeedOptions<S>;
  readonly #logger: Logger;
  readonly #delayMs: number;
  readonly #subscribers = new Set<Subscriber<S>>();
  #unwatch: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #refreshTimer: ReturnType<typeof setInterval> | null = null;
  #reading = false;
  #readAgain = false;

  constructor(hub: RealtimeHub, logger: Logger, options: SnapshotFeedOptions<S>) {
    this.#hub = hub;
    this.#o = options;
    this.#logger = logger;
    this.#delayMs = options.delayMs ?? SNAPSHOT_DELAY_MS;
  }

  subscribe(send: Subscriber<S>['send'], end: () => void): () => void {
    const subscriber: Subscriber<S> = { send, end, sent: null };
    this.#subscribers.add(subscriber);
    this.#unwatch ??= this.#hub.watchAll(
      (_projectId, event) => {
        if (this.#o.touches(event)) this.#schedule(this.#delayMs);
      },
      () => {
        // The hub closes on shutdown and when the agent host resyncs: end every stream, so
        // browsers reconnect and read afresh.
        for (const s of [...this.#subscribers]) s.end();
      },
    );
    if (this.#o.refreshMs !== undefined) {
      this.#refreshTimer ??= setInterval(() => {
        this.#schedule(0);
      }, this.#o.refreshMs);
    }
    this.#schedule(0);
    return () => {
      this.#subscribers.delete(subscriber);
      if (this.#subscribers.size > 0) return;
      this.#unwatch?.();
      this.#unwatch = null;
      if (this.#timer) clearTimeout(this.#timer);
      this.#timer = null;
      if (this.#retryTimer) clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
      if (this.#refreshTimer) clearInterval(this.#refreshTimer);
      this.#refreshTimer = null;
    };
  }

  #schedule(delayMs: number): void {
    if (this.#reading) {
      this.#readAgain = true;
      return;
    }
    if (this.#timer) {
      if (delayMs > 0) return;
      clearTimeout(this.#timer);
    }
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#read();
    }, delayMs);
  }

  async #read(): Promise<void> {
    if (this.#subscribers.size === 0) return;
    this.#reading = true;
    try {
      const snapshot = await this.#o.load();
      const json = JSON.stringify(snapshot);
      for (const s of this.#subscribers) {
        if (s.sent === json) continue;
        s.sent = json;
        s.send(snapshot);
      }
    } catch (err) {
      this.#logger.error({ err }, 'reading a snapshot feed failed');
      this.#retryTimer ??= setTimeout(() => {
        this.#retryTimer = null;
        this.#schedule(0);
      }, this.#delayMs * RETRY_DELAYS);
    } finally {
      this.#reading = false;
      if (this.#readAgain) {
        this.#readAgain = false;
        this.#schedule(this.#delayMs);
      }
    }
  }
}
