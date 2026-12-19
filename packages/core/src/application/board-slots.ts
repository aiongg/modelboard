import {
  placeOnBoard,
  removeFromBoard,
  removeManyFromBoard,
  restoreOnBoard,
} from '@modelboard/shared';
import type { BoardSlot, BoardSlotRef } from '@modelboard/shared';
import { ConflictError, InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type {
  BoardEventPublisher,
  Clock,
  Repositories,
  TransactionRunner,
} from '../domain/ports.ts';

export interface BoardSlotDeps {
  repos: Repositories;
  tx: TransactionRunner;
  clock: Clock;
  events: BoardEventPublisher;
}

/** The task or chat must exist, and a task be open. */
const checkPlaceable = async (r: Repositories, ref: BoardSlotRef): Promise<void> => {
  const reason = await unplaceable(r, ref);
  if (reason) throw reason;
};

const unplaceable = async (r: Repositories, ref: BoardSlotRef): Promise<Error | null> => {
  if (ref.kind === 'task') {
    const task = await r.tasks.findById(ref.id);
    if (!task) return new NotFoundError('task', ref.id);
    if (task.lifecycle !== 'open') return new InvalidInputError(`Task ${ref.id} is closed`);
  } else {
    const agent = await r.agents.findById(ref.id);
    if (!agent) return new NotFoundError('agent', ref.id);
    if (agent.taskId !== null) {
      return new InvalidInputError(`Agent ${ref.id} is a session of a task; place the task`);
    }
  }
  return null;
};

/** The owner's board: this instance's own, across all projects. Only the owner changes it. */
export const makeBoardSlotUseCases = ({ repos, tx, clock, events }: BoardSlotDeps) => {
  const write = async (
    work: (r: Repositories, slots: BoardSlot[]) => Promise<BoardSlot[] | null>,
  ): Promise<BoardSlot[]> => {
    const { slots, changed } = await tx.run(async (r) => {
      const current = await r.boardSlots.list();
      const next = await work(r, current);
      if (next === null) return { slots: current, changed: false };
      await r.boardSlots.replaceAll(next);
      return { slots: next, changed: true };
    });
    if (changed) events.publishBoard({ type: 'board.slots', slots });
    return slots;
  };

  return {
    listSlots: (): Promise<BoardSlot[]> => repos.boardSlots.list(),

    /** See `placeOnBoard`; placing an item where it is already changes nothing. */
    place: (ref: BoardSlotRef, index: number): Promise<BoardSlot[]> =>
      write(async (r, slots) => {
        const reserved = await r.boardSlots.reservedIndexes();
        const next = placeOnBoard(slots, ref, index, { pinnedAt: clock.now(), reserved });
        if (!next) throw new ConflictError('board', String(index), 'no free slot from there');
        if (
          slots.some((s) => s.index === index && s.ref.kind === ref.kind && s.ref.id === ref.id)
        ) {
          return null;
        }
        await checkPlaceable(r, ref);
        return next;
      }),

    /** Empties the item's slot; succeeds when it is not on the board. */
    remove: (ref: BoardSlotRef): Promise<BoardSlot[]> =>
      write((_r, slots) => {
        const next = removeFromBoard(slots, ref);
        return Promise.resolve(next.length === slots.length ? null : next);
      }),

    /** Empties the slots of all of `refs` at once; ones not on the board are skipped. */
    removeMany: (refs: readonly BoardSlotRef[]): Promise<BoardSlot[]> =>
      write((_r, slots) => {
        const next = removeManyFromBoard(slots, refs);
        return Promise.resolve(next.length === slots.length ? null : next);
      }),

    /**
     * Puts `restored` back with their times (see `restoreOnBoard`); a closed or deleted task or
     * chat is skipped, so Undo restores what it still can.
     */
    restore: (restored: readonly BoardSlot[]): Promise<BoardSlot[]> =>
      write(async (r, slots) => {
        const taskIds = restored.flatMap((s) => (s.ref.kind === 'task' ? [s.ref.id] : []));
        const open = new Set(
          (await r.tasks.findByIds(taskIds)).filter((t) => t.lifecycle === 'open').map((t) => t.id),
        );
        const placeable: BoardSlot[] = [];
        for (const slot of restored) {
          const ok =
            slot.ref.kind === 'task'
              ? open.has(slot.ref.id)
              : (await unplaceable(r, slot.ref)) === null;
          if (ok) placeable.push(slot);
        }
        const next = restoreOnBoard(slots, placeable, await r.boardSlots.reservedIndexes());
        return next.length === slots.length ? null : next;
      }),
  };
};

export type BoardSlotUseCases = ReturnType<typeof makeBoardSlotUseCases>;
