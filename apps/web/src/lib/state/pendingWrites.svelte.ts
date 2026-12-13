import type { TaskWrite } from '../core/taskWrites.ts';
import { writeLane } from '../core/taskWrites.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { createTaskWriteRetry } from '../sync/taskWriteRetry.ts';
import { WriteQueue, type QueuedWrite } from '../sync/writeQueue.ts';

/**
 * The owner's task, ask and board writes the server has not taken yet, kept across reloads.
 * Stores show them over the server's state until each is through.
 */
export class PendingWrites {
  pending = $state.raw<readonly TaskWrite[]>([]);
  readonly #queue: WriteQueue<TaskWrite>;

  constructor(
    journal: KeyedStorage<QueuedWrite<TaskWrite>>,
    send: (write: TaskWrite) => Promise<void>,
    onFailed: (write: TaskWrite, error: unknown) => void,
  ) {
    this.#queue = new WriteQueue({
      lane: writeLane,
      send,
      journal,
      onFailed,
      shouldRetry: createTaskWriteRetry(),
    });
    this.pending = this.#queue.pending;
    this.#queue.onChange(() => {
      this.pending = this.#queue.pending;
    });
  }

  push(write: TaskWrite): void {
    this.#queue.push(write);
  }

  /** Sends what an earlier page left; call once the stores that take the answers exist. */
  start(): void {
    this.#queue.start();
  }

  retryNow(): void {
    this.#queue.retryNow();
  }

  dispose(): void {
    this.#queue.dispose();
  }
}
