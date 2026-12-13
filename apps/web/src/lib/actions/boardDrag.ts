import type { BoardSlotRef } from '@modelboard/shared';
import type { Attachment } from 'svelte/attachments';
import { edgeScrollStep } from '../core/boardGrid.ts';

/** What a row or tile carries while dragged towards the board. */
export interface BoardDragPayload {
  readonly ref: BoardSlotRef;
  /** Shown under the pointer while dragging, e.g. `MB-142 Fix the login`. */
  readonly label: string;
}

/** Where a drag is, in viewport pixels. */
export interface DragPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Marks a board slot as a drop target: the attribute's value is the slot index. A drop lands
 * on the innermost marked element under the pointer.
 */
export const BOARD_SLOT_ATTR = 'data-board-slot';

/** Marks the board's scroller: a drag near its top or bottom edge scrolls it. */
export const BOARD_SCROLL_ATTR = 'data-board-scroll';

/** A press inside an element with this attribute (a tile's pin) never starts a drag. */
export const DRAG_IGNORE_ATTR = 'data-drag-ignore';

/** Pointer travel before a press becomes a drag; less is a click. */
export const DRAG_THRESHOLD_PX = 10;

export interface BoardDragOptions {
  readonly payload: () => BoardDragPayload;
  /**
   * Lifts the element itself: the ghost is a copy of it at its size, held where it was grabbed.
   * Otherwise the ghost is the payload's label.
   */
  readonly lift?: boolean;
  readonly onStart?: (payload: BoardDragPayload, point: DragPoint) => void;
  readonly onMove?: (payload: BoardDragPayload, point: DragPoint) => void;
  /**
   * The drag ended: over the slot `slot` (null: not over a slot) or cancelled (`cancelled`).
   * Always called once per started drag.
   */
  readonly onEnd: (
    payload: BoardDragPayload,
    end: { readonly slot: number | null; readonly point: DragPoint; readonly cancelled: boolean },
  ) => void;
}

/** The board slot under `point`, if any. */
export const slotAt = (point: DragPoint): number | null => {
  const target = document.elementFromPoint(point.x, point.y)?.closest(`[${BOARD_SLOT_ATTR}]`);
  const value = target?.getAttribute(BOARD_SLOT_ATTR);
  const index = value === undefined || value === null ? NaN : Number(value);
  return Number.isInteger(index) && index >= 0 ? index : null;
};

const labelGhost = (label: string): HTMLElement => {
  const ghost = document.createElement('div');
  ghost.textContent = label;
  Object.assign(ghost.style, {
    maxWidth: '280px',
    padding: '6px 10px',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    textOverflow: 'ellipsis',
    font: 'inherit',
    fontSize: 'var(--text-sm)',
    color: 'var(--color-ink)',
    background: 'var(--color-surface)',
    border: '1px solid var(--color-border-strong)',
    borderRadius: 'var(--radius-sm)',
    boxShadow: 'var(--shadow-panel)',
  });
  return ghost;
};

/** A copy of `node` at its size, lifted off the page. */
const liftedGhost = (node: HTMLElement, rect: DOMRect): HTMLElement => {
  const ghost = node.cloneNode(true) as HTMLElement;
  for (const marked of ghost.querySelectorAll(`[${BOARD_SLOT_ATTR}]`)) {
    marked.removeAttribute(BOARD_SLOT_ATTR);
  }
  ghost.removeAttribute(BOARD_SLOT_ATTR);
  Object.assign(ghost.style, {
    width: `${String(rect.width)}px`,
    height: `${String(rect.height)}px`,
    margin: '0',
    opacity: '0.94',
    boxShadow: 'var(--shadow-window)',
    borderRadius: 'var(--radius-md)',
  });
  return ghost;
};

const floating = (ghost: HTMLElement): HTMLElement => {
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  Object.assign(ghost.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    zIndex: '1000',
    pointerEvents: 'none',
  });
  return ghost;
};

/** The board's scroller, if it is on screen. */
const boardScroller = (): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[${BOARD_SCROLL_ATTR}]`);

/**
 * Lets a mouse or pen drag the element onto the board's slots. A press that travels
 * `DRAG_THRESHOLD_PX` starts a drag with a ghost under the pointer, and the click that would
 * follow is swallowed; a shorter press clicks as usual. Escape cancels. Near the board
 * scroller's top or bottom edge the drag scrolls it. Moves are followed on the window, so the
 * element may move in the page while it is dragged.
 */
export const boardDrag =
  (options: BoardDragOptions): Attachment<HTMLElement> =>
  (node) => {
    let press: { id: number; x: number; y: number } | null = null;
    let active: {
      payload: BoardDragPayload;
      ghost: HTMLElement;
      /** Where the ghost is held, from the pointer. */
      offset: DragPoint;
      point: DragPoint;
      frame: number;
      userSelect: string;
    } | null = null;
    let swallowClick = false;

    const place = (drag: NonNullable<typeof active>) => {
      const x = drag.point.x - drag.offset.x;
      const y = drag.point.y - drag.offset.y;
      drag.ghost.style.transform = `translate(${String(x)}px, ${String(y)}px)`;
    };

    const scrollFrame = () => {
      const drag = active;
      if (!drag) return;
      const scroller = boardScroller();
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        const inside = drag.point.x >= rect.left && drag.point.x <= rect.right;
        const step = inside ? edgeScrollStep(drag.point.y, rect.top, rect.bottom) : 0;
        if (step !== 0) {
          const before = scroller.scrollTop;
          scroller.scrollTop += step;
          if (scroller.scrollTop !== before) options.onMove?.(drag.payload, drag.point);
        }
      }
      drag.frame = requestAnimationFrame(scrollFrame);
    };

    const unlisten = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
    };

    const finish = (point: DragPoint, cancelled: boolean) => {
      const drag = active;
      active = null;
      press = null;
      unlisten();
      if (!drag) return;
      cancelAnimationFrame(drag.frame);
      drag.ghost.remove();
      document.body.style.userSelect = drag.userSelect;
      options.onEnd(drag.payload, {
        slot: cancelled ? null : slotAt(point),
        point,
        cancelled,
      });
    };

    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !active) return;
      event.preventDefault();
      event.stopPropagation();
      finish({ x: 0, y: 0 }, true);
    }

    function onMove(event: PointerEvent) {
      if (press?.id !== event.pointerId) return;
      const point = { x: event.clientX, y: event.clientY };
      if (!active) {
        if (Math.hypot(point.x - press.x, point.y - press.y) < DRAG_THRESHOLD_PX) return;
        const payload = options.payload();
        const rect = node.getBoundingClientRect();
        active = options.lift
          ? {
              payload,
              ghost: floating(liftedGhost(node, rect)),
              offset: { x: press.x - rect.left, y: press.y - rect.top },
              point,
              frame: 0,
              userSelect: document.body.style.userSelect,
            }
          : {
              payload,
              ghost: floating(labelGhost(payload.label)),
              offset: { x: -12, y: -12 },
              point,
              frame: 0,
              userSelect: document.body.style.userSelect,
            };
        document.body.append(active.ghost);
        document.body.style.userSelect = 'none';
        window.getSelection()?.removeAllRanges();
        window.addEventListener('keydown', onKey, true);
        active.frame = requestAnimationFrame(scrollFrame);
        swallowClick = true;
        options.onStart?.(payload, point);
      }
      active.point = point;
      place(active);
      options.onMove?.(active.payload, point);
    }

    function onUp(event: PointerEvent) {
      if (press?.id !== event.pointerId) return;
      finish({ x: event.clientX, y: event.clientY }, false);
    }

    function onCancel(event: PointerEvent) {
      if (press?.id !== event.pointerId) return;
      finish({ x: event.clientX, y: event.clientY }, true);
    }

    const onDown = (event: PointerEvent) => {
      swallowClick = false;
      if (event.button !== 0 || event.pointerType === 'touch') return;
      if (event.target instanceof Element && event.target.closest(`[${DRAG_IGNORE_ATTR}]`)) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    };

    const onClick = (event: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopPropagation();
    };

    node.addEventListener('pointerdown', onDown);
    node.addEventListener('click', onClick, true);
    return () => {
      finish({ x: 0, y: 0 }, true);
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('click', onClick, true);
    };
  };
