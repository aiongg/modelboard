import { placeOnBoard, removeFromBoard } from '@modelboard/shared';
import type { BoardSlot, BoardSlotRef } from '@modelboard/shared';
import { ConflictError, InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type { BoardEventPublisher, Repositories, TransactionRunner } from '../domain/ports.ts';

export interface BoardSlotDeps {
  repos: Repositories;
  tx: TransactionRunner;
  events: BoardEventPublisher;
}

/** A task or chat of this instance must exist, and a task be open; another machine's are not checked. */
const checkPlaceable = async (r: Repositories, ref: BoardSlotRef): Promise<void> => {
  if (ref.machine !== null) return;
  if (ref.kind === 'task') {
    const task = await r.tasks.findById(ref.id);
    if (!task) throw new NotFoundError('task', ref.id);
    if (task.lifecycle !== 'open') throw new InvalidInputError(`Task ${ref.id} is closed`);
  } else {
    const agent = await r.agents.findById(ref.id);
    if (!agent) throw new NotFoundError('agent', ref.id);
    if (agent.taskId !== null) {
      throw new InvalidInputError(`Agent ${ref.id} is a session of a task; place the task`);
    }
  }
};

/** The owner's board: this instance's own, across all projects. Only the owner changes it. */
export const makeBoardSlotUseCases = ({ repos, tx, events }: BoardSlotDeps) => {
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
        const next = placeOnBoard(slots, ref, index, await r.boardSlots.reservedIndexes());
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
  };
};

export type BoardSlotUseCases = ReturnType<typeof makeBoardSlotUseCases>;
