import type { Ask, AskAnswer, AskId, MachineId, TaskFeedMessage, TaskId } from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { nowTimestamp } from '../core/clock.ts';
import { byId, groupBy, withEntry } from '../core/taskFeed.ts';
import { withAskWrites } from '../core/taskWrites.ts';
import type { PendingWrites } from './pendingWrites.svelte.ts';

/** Unanswered asks of every project's open tasks, with the owner's answers shown at once. */
export class AsksStore {
  readonly #byMachine = new SvelteMap<MachineId | null, ReadonlyMap<AskId, Ask>>();
  readonly #writes: PendingWrites;

  /** Every known ask, answers not yet through applied. */
  readonly #all = $derived.by(() => {
    const writes = this.#writes.pending;
    return byId(
      [...this.#byMachine.values()].flatMap((asks) =>
        [...asks.values()].map((ask) => withAskWrites(ask, writes)),
      ),
    );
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

  applyFeed(message: TaskFeedMessage, machine: MachineId | null): void {
    if (message.type === 'snapshot') {
      this.#byMachine.set(machine, byId(message.asks.filter((a) => a.answer === null)));
    } else if (message.type === 'ask.upserted') {
      this.upsert(message.ask, machine);
    }
  }

  /** An ask from an event or an answer the server returned. */
  upsert(ask: Ask, machine: MachineId | null): void {
    const asks = this.#byMachine.get(machine);
    const known = asks?.get(ask.id);
    if (known && known.updatedAt > ask.updatedAt) return;
    this.#byMachine.set(machine, withEntry(asks ?? byId<AskId, Ask>([]), ask.id, ask));
  }

  /** Forgets a machine that is no longer listed. */
  drop(machine: MachineId): void {
    this.#byMachine.delete(machine);
  }
}
