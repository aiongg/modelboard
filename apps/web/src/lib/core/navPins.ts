import { sameSlotRef, type BoardSlot, type BoardSlotRef } from '@modelboard/shared';

/** Where a row dragged over the side nav would land. */
export type NavPinDrop =
  /** Into the pinned group, before its `at`th row (the row count: after the last). */
  | { readonly kind: 'pin'; readonly at: number }
  /** Below the pinned group. */
  | { readonly kind: 'unpin' };

/** The board write a drop makes. */
export type NavPinWrite =
  | { readonly kind: 'place'; readonly index: number }
  /** Into the first empty slot: nothing pinned is shown to place it next to. */
  | { readonly kind: 'pin' }
  | { readonly kind: 'remove' };

/** How many of the rows, by their vertical midpoints in order, lie above `y`. */
export const insertAt = (mids: readonly number[], y: number): number =>
  mids.filter((mid) => mid < y).length;

/**
 * The write that drops `ref` at `drop`, given the pinned rows the nav shows in board order;
 * null when it changes nothing. A row placed before another takes that row's slot and the
 * board shifts the rest along (shared `placeOnBoard`); one placed last takes the slot after
 * the last shown row. Pins the nav does not show (other projects, other kinds) stay in place.
 */
export const navPinWrite = (
  pinned: readonly BoardSlot[],
  ref: BoardSlotRef,
  drop: NavPinDrop,
): NavPinWrite | null => {
  const from = pinned.findIndex((s) => sameSlotRef(s.ref, ref));
  if (drop.kind === 'unpin') return from === -1 ? null : { kind: 'remove' };
  if (from !== -1 && (drop.at === from || drop.at === from + 1)) return null;
  const others = pinned.filter((_, i) => i !== from);
  const at = from !== -1 && drop.at > from ? drop.at - 1 : drop.at;
  const next = others[at];
  if (next) return { kind: 'place', index: next.index };
  const last = others.at(-1);
  return last ? { kind: 'place', index: last.index + 1 } : { kind: 'pin' };
};
