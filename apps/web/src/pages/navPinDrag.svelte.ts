import type { BoardSlot, BoardSlotRef } from '@modelboard/shared';
import type { Attachment } from 'svelte/attachments';
import type { NavItemView, NavPinDragView } from '../components/types.ts';
import { boardDrag, type BoardDragOptions, type DragPoint } from '../lib/actions/boardDrag.ts';
import { navPinDropAt } from '../lib/actions/navPinDrop.ts';
import { navPinWrite, type NavPinDrop, type NavPinWrite } from '../lib/core/navPins.ts';
import { ROW_HOLD_MS } from '../lib/core/rowSwipe.ts';
import type { BoardSlotsStore } from '../lib/state/boardSlotsStore.svelte.ts';

export interface NavPinDragOptions {
  /** The pinned rows as the side nav shows them, in board order. */
  readonly pinned: () => readonly NavItemView[];
  /** The board slot a drag targets changed (null: none), e.g. to show it on the board. */
  readonly onOver?: (ref: BoardSlotRef, slot: number | null) => void;
  /** Every drag's end; `slot` is the board slot under it, as `boardDrag` reports. */
  readonly onEnd?: BoardDragOptions['onEnd'];
  /**
   * A finger held still on a row for `ROW_HOLD_MS` (its menu); moving it on drags the row,
   * calling the returned function first.
   */
  readonly onHold?: (item: NavItemView, point: DragPoint) => () => void;
}

const labelOf = (item: NavItemView): string =>
  item.path === null
    ? `${item.projectKey} ${item.title}`
    : `${item.projectKey}-${item.path} ${item.title}`;

const sameDrop = (a: NavPinDrop | null, b: NavPinDrop | null): boolean =>
  a === null || b === null
    ? a === b
    : a.kind === b.kind && (a.kind === 'unpin' || (b.kind === 'pin' && a.at === b.at));

interface Row {
  item: NavItemView;
  readonly attach: Attachment<HTMLElement>;
}

/**
 * Dragging the side nav's rows by mouse, or by a finger held and then moved: into the pinned group pins at the drop
 * position, within it reorders, below it unpins. The board's slots order the pins.
 */
export class NavPinDrag {
  readonly #slots: BoardSlotsStore;
  readonly #options: NavPinDragOptions;
  // One attachment per row for its life, so a drag outlives the re-renders it causes.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- attachment cache, not state
  readonly #rows = new Map<string, Row>();

  /** The drag in progress; null when none. */
  view = $state.raw<NavPinDragView | null>(null);

  constructor(slots: BoardSlotsStore, options: NavPinDragOptions) {
    this.#slots = slots;
    this.#options = options;
  }

  /** The drag gesture of `item`'s row. */
  readonly row = (item: NavItemView): Attachment<HTMLElement> => {
    const known = this.#rows.get(item.id);
    if (known) {
      known.item = item;
      return known.attach;
    }
    const entry: Row = {
      item,
      attach: boardDrag({
        lift: true,
        touch: true,
        ...(this.#options.onHold && {
          holdMs: ROW_HOLD_MS,
          onHold: (point: DragPoint) =>
            this.#options.onHold?.(entry.item, point) ?? (() => undefined),
        }),
        payload: () => ({ ref: entry.item.ref, label: labelOf(entry.item) }),
        onStart: () => {
          this.view = { dragged: entry.item.id, drop: null };
        },
        onMove: (payload, point) => {
          this.#over(entry.item.id, payload.ref, point);
        },
        onOver: (payload, slot) => {
          this.#options.onOver?.(payload.ref, slot);
        },
        onEnd: (payload, end) => {
          this.view = null;
          const write = end.cancelled ? null : this.#write(payload.ref, navPinDropAt(end.point));
          if (write) this.#apply(payload.ref, write);
          this.#options.onEnd?.(payload, end);
        },
      }),
    };
    this.#rows.set(item.id, entry);
    return entry.attach;
  };

  #over(dragged: string, ref: BoardSlotRef, point: DragPoint): void {
    const drop = navPinDropAt(point);
    // Only drops that change something are shown.
    const shown = this.#write(ref, drop) === null ? null : drop;
    if (this.view?.dragged === dragged && sameDrop(this.view.drop, shown)) return;
    this.view = { dragged, drop: shown };
  }

  #write(ref: BoardSlotRef, drop: NavPinDrop | null): NavPinWrite | null {
    if (drop === null) return null;
    const pinned = this.#options.pinned().flatMap((item): BoardSlot[] => {
      const index = this.#slots.slotOf(item.ref);
      return index === null ? [] : [{ index, ref: item.ref, pinnedAt: null }];
    });
    return navPinWrite(pinned, ref, drop);
  }

  #apply(ref: BoardSlotRef, write: NavPinWrite): void {
    if (write.kind === 'remove') this.#slots.remove(ref);
    else if (write.kind === 'pin') this.#slots.pin(ref);
    else this.#slots.place(ref, write.index);
  }
}
