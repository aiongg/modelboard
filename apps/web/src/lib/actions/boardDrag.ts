import type { BoardSlotRef } from '@modelboard/shared';
import type { Attachment } from 'svelte/attachments';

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

/** Pointer travel before a press becomes a drag; less is a click. */
export const DRAG_THRESHOLD_PX = 10;

export interface BoardDragOptions {
  readonly payload: () => BoardDragPayload;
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

const ghostOf = (label: string): HTMLElement => {
  const ghost = document.createElement('div');
  ghost.textContent = label;
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    zIndex: '1000',
    maxWidth: '280px',
    padding: '6px 10px',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    textOverflow: 'ellipsis',
    pointerEvents: 'none',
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

/**
 * Lets a mouse or pen drag the element out to the board. A press that travels
 * `DRAG_THRESHOLD_PX` starts a drag with a label under the pointer, and the click that would
 * follow is swallowed; a shorter press clicks as usual. Escape cancels.
 */
export const boardDrag =
  (options: BoardDragOptions): Attachment<HTMLElement> =>
  (node) => {
    let press: { id: number; x: number; y: number } | null = null;
    let active: { payload: BoardDragPayload; ghost: HTMLElement } | null = null;
    let swallowClick = false;

    const place = (ghost: HTMLElement, point: DragPoint) => {
      ghost.style.transform = `translate(${String(point.x + 12)}px, ${String(point.y + 12)}px)`;
    };

    const finish = (point: DragPoint, cancelled: boolean) => {
      const drag = active;
      active = null;
      press = null;
      if (!drag) return;
      drag.ghost.remove();
      window.removeEventListener('keydown', onKey, true);
      options.onEnd(drag.payload, {
        slot: cancelled ? null : slotAt(point),
        point,
        cancelled,
      });
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !active) return;
      event.preventDefault();
      event.stopPropagation();
      finish({ x: 0, y: 0 }, true);
    };

    const onDown = (event: PointerEvent) => {
      swallowClick = false;
      if (event.button !== 0 || event.pointerType === 'touch') return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };

    const onMove = (event: PointerEvent) => {
      if (press?.id !== event.pointerId) return;
      const point = { x: event.clientX, y: event.clientY };
      if (!active) {
        if (Math.hypot(point.x - press.x, point.y - press.y) < DRAG_THRESHOLD_PX) return;
        node.setPointerCapture(event.pointerId);
        const payload = options.payload();
        active = { payload, ghost: ghostOf(payload.label) };
        document.body.append(active.ghost);
        window.addEventListener('keydown', onKey, true);
        swallowClick = true;
        options.onStart?.(payload, point);
      }
      place(active.ghost, point);
      options.onMove?.(active.payload, point);
    };

    const onUp = (event: PointerEvent) => {
      if (press?.id !== event.pointerId) return;
      if (active) finish({ x: event.clientX, y: event.clientY }, false);
      press = null;
    };

    const onCancel = (event: PointerEvent) => {
      if (press?.id !== event.pointerId) return;
      finish({ x: event.clientX, y: event.clientY }, true);
    };

    const onClick = (event: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopPropagation();
    };

    node.addEventListener('pointerdown', onDown);
    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', onUp);
    node.addEventListener('pointercancel', onCancel);
    node.addEventListener('click', onClick, true);
    return () => {
      if (active) finish({ x: 0, y: 0 }, true);
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', onUp);
      node.removeEventListener('pointercancel', onCancel);
      node.removeEventListener('click', onClick, true);
    };
  };
