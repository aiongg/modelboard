import type { Ask, AskAnswer, AskId, TaskFeedMessage, TaskId } from '@modelboard/shared';
import { nowTimestamp } from '../core/clock.ts';
import { byId, groupBy, withEntry } from '../core/taskFeed.ts';
import { withAskWrites } from '../core/taskWrites.ts';
import type { PendingWrites } from './pendingWrites.svelte.ts';

/** Unanswered asks of every project's open tasks, with the owner's answers shown at once. */
export class AsksStore {
  #asks = $state.raw<ReadonlyMap<AskId, Ask>>(byId<AskId, Ask>([]));
  readonly #writes: PendingWrites;

  /** Every known ask, answers not yet through applied. */
  readonly #all = $derived.by(() => {
    const writes = this.#writes.pending;
    return byId([...this.#asks.values()].map((ask) => withAskWrites(ask, writes)));
  });

  /** Open asks by task. */
  readonly #openByTask = $derived(
    groupBy(this.#all.values(), (ask) => (ask.answer === null ? ask.taskId : null)),
  );

  constructor(writes: PendingWrites) {
    this.#writes = writes;
  }

  get(id: AskId): Ask | undefined {
    return this.#all.get(id);
  }

  /** The task's unanswered asks, oldest first. */
  openFor(taskId: TaskId): readonly Ask[] {
    return this.#openByTask.get(taskId) ?? [];
  }

  /** Answers as the owner; the ask closes at once and the answer is sent until it is through. */
  answer(id: AskId, answer: AskAnswer): void {
    this.#writes.push({ kind: 'answer', askId: id, answer, at: nowTimestamp() });
  }

  applyFeed(message: TaskFeedMessage): void {
    if (message.type === 'snapshot') {
      this.#asks = byId(message.asks.filter((a) => a.answer === null));
    } else if (message.type === 'ask.upserted') {
      this.upsert(message.ask);
    }
  }

  /** An ask from an event or an answer the server returned. */
  upsert(ask: Ask): void {
    const known = this.#asks.get(ask.id);
    if (known && known.updatedAt > ask.updatedAt) return;
    this.#asks = withEntry(this.#asks, ask.id, ask);
  }
}
