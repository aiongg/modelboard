import { z } from 'zod';
import { AgentId, TaskId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

/** The board's most slots; tiles fill them in reading order, four to a row. */
export const BOARD_SLOTS_MAX = 400;

export const SlotIndex = z
  .number()
  .int()
  .min(0)
  .max(BOARD_SLOTS_MAX - 1);

/** What a slot holds: a task or a chat. */
export const BoardSlotRef = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('task'), id: TaskId }),
  z.object({ kind: z.literal('chat'), id: AgentId }),
]);
export type BoardSlotRef = z.infer<typeof BoardSlotRef>;

/** One filled slot of the owner's board, which spans every project. Empty slots have no row. */
export const BoardSlot = z.object({
  index: SlotIndex,
  ref: BoardSlotRef,
  /**
   * When the owner last pinned or moved it; tiles shifted along by another keep theirs. Null when
   * a release without it wrote the slot.
   */
  pinnedAt: Timestamp.nullable().default(null),
});
export type BoardSlot = z.infer<typeof BoardSlot>;

export const sameSlotRef = (a: BoardSlotRef, b: BoardSlotRef): boolean =>
  a.kind === b.kind && a.id === b.id;

const byIndex = (a: BoardSlot, b: BoardSlot): number => a.index - b.index;

/** The slots without `ref`; its slot becomes empty. */
export const removeFromBoard = (slots: readonly BoardSlot[], ref: BoardSlotRef): BoardSlot[] =>
  slots.filter((s) => !sameSlotRef(s.ref, ref)).sort(byIndex);

/** The slots without any of `refs`; theirs become empty. */
export const removeManyFromBoard = (
  slots: readonly BoardSlot[],
  refs: readonly BoardSlotRef[],
): BoardSlot[] => slots.filter((s) => !refs.some((r) => sameSlotRef(s.ref, r))).sort(byIndex);

export interface PlaceOptions {
  /** What the placed item's `pinnedAt` becomes. */
  readonly pinnedAt?: Timestamp | null;
  /** Slots holding what this release cannot read. */
  readonly reserved?: ReadonlySet<number>;
}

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
  { pinnedAt = null, reserved = new Set() }: PlaceOptions = {},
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
  return [...shifted, { index, ref, pinnedAt }].sort(byIndex);
};

/**
 * The slots with `restored` put back where they were, with their `pinnedAt`, in index order:
 * what Undo of unpinning several does. One already on the board, or that no longer fits, is
 * left out, so restoring twice changes nothing more.
 */
export const restoreOnBoard = (
  slots: readonly BoardSlot[],
  restored: readonly BoardSlot[],
  reserved: ReadonlySet<number> = new Set(),
): BoardSlot[] => {
  let shown = [...slots].sort(byIndex);
  for (const slot of [...restored].sort(byIndex)) {
    if (shown.some((s) => sameSlotRef(s.ref, slot.ref))) continue;
    shown =
      placeOnBoard(shown, slot.ref, slot.index, { pinnedAt: slot.pinnedAt, reserved }) ?? shown;
  }
  return shown;
};
