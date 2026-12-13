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
 * tiles after it up to the next empty slot shift along by one. Placing an item where it already
 * is changes nothing. Undefined when the shift would run past the last slot.
 */
export const placeOnBoard = (
  slots: readonly BoardSlot[],
  ref: BoardSlotRef,
  index: number,
): BoardSlot[] | undefined => {
  const current = slots.find((s) => sameSlotRef(s.ref, ref));
  if (current?.index === index) return [...slots].sort(byIndex);
  const others = removeFromBoard(slots, ref);
  const taken = new Set(others.map((s) => s.index));
  let gap = index;
  while (taken.has(gap)) gap++;
  if (gap >= BOARD_SLOTS_MAX) return undefined;
  const shifted = others.map((s) =>
    s.index >= index && s.index < gap ? { ...s, index: s.index + 1 } : s,
  );
  return [...shifted, { index, ref }].sort(byIndex);
};
