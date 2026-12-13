import type { Ask, AskAnswer, AskId, MachineId, TaskFeedMessage, TaskId } from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { nowTimestamp } from '../core/clock.ts';
import { withAskWrites } from '../core/taskWrites.ts';
import type { PendingWrites } from './pendingWrites.svelte.ts';

/** Unanswered asks of every project's open tasks, with the owner's answers shown at once. */
export class AsksStore {
  readonly #byMachine = new SvelteMap<MachineId | null, ReadonlyMap<AskId, Ask>>();
  readonly #writes: PendingWrites;

  /** Every known ask, answers not yet through applied. */
  readonly #all = $derived.by(() => {
    const writes = this.#writes.pending;
    const all = new Map<AskId, Ask>();
    for (const asks of this.#byMachine.values()) {
      for (const ask of asks.values()) all.set(ask.id, withAskWrites(ask, writes));
    }
    return all;
  });

  /** Open asks by task. */
  readonly #openByTask = $derived.by(() => {
    const byTask = new Map<TaskId, Ask[]>();
    for (const ask of this.#all.values()) {
      if (ask.answer !== null) continue;
      const list = byTask.get(ask.taskId);
      if (list) list.push(ask);
      else byTask.set(ask.taskId, [ask]);
    }
    return byTask;
  });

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
      this.#byMachine.set(
        machine,
        new Map(message.asks.filter((a) => a.answer === null).map((a) => [a.id, a])),
      );
    } else if (message.type === 'ask.upserted') {
      this.upsert(message.ask, machine);
    }
  }

  /** An ask from an event or an answer the server returned. */
  upsert(ask: Ask, machine: MachineId | null): void {
    const asks = new Map(this.#byMachine.get(machine));
    const known = asks.get(ask.id);
    if (known && known.updatedAt > ask.updatedAt) return;
    asks.set(ask.id, ask);
    this.#byMachine.set(machine, asks);
  }

  /** Forgets a machine that is no longer listed. */
  drop(machine: MachineId): void {
    this.#byMachine.delete(machine);
  }
}
