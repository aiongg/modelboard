import { z } from 'zod';
import { AgentId, MachineId, TaskId } from './ids.ts';

/** The board's most slots; tiles fill them in reading order, four to a row. */
export const BOARD_SLOTS_MAX = 400;

export const SlotIndex = z
  .number()
  .int()
  .min(0)
  .max(BOARD_SLOTS_MAX - 1);

/**
 * What a slot holds: a task or a chat, on this instance (`machine` null) or on a paired
 * machine.
 */
export const BoardSlotRef = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('task'), id: TaskId, machine: MachineId.nullable().default(null) }),
  z.object({ kind: z.literal('chat'), id: AgentId, machine: MachineId.nullable().default(null) }),
]);
export type BoardSlotRef = z.infer<typeof BoardSlotRef>;

/** One filled slot of the owner's board, which spans every project. Empty slots have no row. */
export const BoardSlot = z.object({ index: SlotIndex, ref: BoardSlotRef });
export type BoardSlot = z.infer<typeof BoardSlot>;

export const sameSlotRef = (a: BoardSlotRef, b: BoardSlotRef): boolean =>
  a.kind === b.kind && a.id === b.id && a.machine === b.machine;

const byIndex = (a: BoardSlot, b: BoardSlot): number => a.index - b.index;

/** The slots without `ref`; its slot becomes empty. */
export const removeFromBoard = (slots: readonly BoardSlot[], ref: BoardSlotRef): BoardSlot[] =>
  slots.filter((s) => !sameSlotRef(s.ref, ref)).sort(byIndex);

/**
 * The slots with `ref` at `index`, like an app icon dropped on a phone's home screen: an item
 * already on the board moves (its old slot empties), and when `index` is taken, it and the
 * tiles after it up to the next empty slot shift along by one. `reserved` slots hold what this
 * release cannot read: they count as taken and never move, so tiles shift past them. Placing an
 * item where it already is changes nothing. Undefined when `index` is reserved or the shift
 * would run past the last slot.
 */
export const placeOnBoard = (
  slots: readonly BoardSlot[],
  ref: BoardSlotRef,
  index: number,
  reserved: ReadonlySet<number> = new Set(),
): BoardSlot[] | undefined => {
  const current = slots.find((s) => sameSlotRef(s.ref, ref));
  if (current?.index === index) return [...slots].sort(byIndex);
  if (reserved.has(index)) return undefined;
  const others = removeFromBoard(slots, ref);
  const taken = new Map(others.map((s) => [s.index, s]));
  // The run of free-to-move positions from `index` up to the first gap, skipping reserved ones.
  const run = [index];
  for (let p = index; taken.has(p);) {
    do {
      p++;
    } while (reserved.has(p));
    run.push(p);
  }
  const gap = run[run.length - 1] ?? index;
  if (gap >= BOARD_SLOTS_MAX) return undefined;
  const moved = new Map<number, number>(run.slice(0, -1).map((p, i) => [p, run[i + 1] ?? p]));
  const shifted = others.map((s) => {
    const to = moved.get(s.index);
    return to === undefined ? s : { ...s, index: to };
  });
  return [...shifted, { index, ref }].sort(byIndex);
};
