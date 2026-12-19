import type { BoardSlotRef } from '@modelboard/shared';
import type { Attachment } from 'svelte/attachments';
import { dragTarget, edgeScrollStep, type DragHit } from '../core/boardGrid.ts';

/** What a dragged element carries. */
export interface DragPayload {
  /** Shown under the pointer while dragging, e.g. `MB-142 Fix the login`. */
  readonly label: string;
}

/** What a row or tile carries while dragged towards the board. */
export interface BoardDragPayload extends DragPayload {
  readonly ref: BoardSlotRef;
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

/** Marks the board's grid of slots: between its slots a drag keeps the slot it was over. */
export const BOARD_GRID_ATTR = 'data-board-grid';

/** Marks the board's scroller: a drag near its top or bottom edge scrolls it. */
export const BOARD_SCROLL_ATTR = 'data-board-scroll';

/**
 * Marks another scroller a drag scrolls near its edges, e.g. the side nav. Its
 * `scroll-padding-top` (a sticky header) moves the top edge down.
 */
export const DRAG_SCROLL_ATTR = 'data-drag-scroll';

/** A press inside an element with this attribute (a tile's pin) never starts a drag. */
export const DRAG_IGNORE_ATTR = 'data-drag-ignore';

/** Pointer travel before a press becomes a drag; less is a click. */
export const DRAG_THRESHOLD_PX = 10;

/** How long a finger holds still to lift the element. */
export const LONG_PRESS_MS = 400;

/** Finger travel that turns a long press into a scroll. */
export const LONG_PRESS_SLOP_PX = 8;

export interface BoardDragOptions<P extends DragPayload = BoardDragPayload> {
  readonly payload: () => P;
  /**
   * Lifts the element itself: the ghost is a copy of it at its size, held where it was grabbed.
   * Otherwise the ghost is the payload's label.
   */
  readonly lift?: boolean;
  /**
   * A finger can drag it too: a long press lifts it, then it follows the finger. A finger that
   * moves first scrolls as usual.
   */
  readonly touch?: boolean;
  /**
   * The element is a drag handle styled `touch-action: none`: a finger drags it at once, as a
   * mouse does, with no long press.
   */
  readonly handle?: boolean;
  /**
   * With `touch`: a finger held still for `holdMs` calls this instead of lifting the element,
   * e.g. to open a menu. Moving the finger after that lifts it, calling the returned function
   * first (to close the menu); letting go leaves what `onHold` did.
   */
  readonly onHold?: (point: DragPoint) => () => void;
  /** How long a finger holds still for `onHold`; default `LONG_PRESS_MS`. */
  readonly holdMs?: number;
  readonly onStart?: (payload: P, point: DragPoint) => void;
  readonly onMove?: (payload: P, point: DragPoint) => void;
  /**
   * The board slot the drag targets changed (null: none), as `slotAt` finds it; also called
   * once when the drag starts.
   */
  readonly onOver?: (payload: P, slot: number | null) => void;
  /**
   * The drag ended: targeting the slot `slot` (null: none) or cancelled (`cancelled`).
   * Always called once per started drag.
   */
  readonly onEnd: (
    payload: P,
    end: { readonly slot: number | null; readonly point: DragPoint; readonly cancelled: boolean },
  ) => void;
}

const hitAt = (point: DragPoint): DragHit => {
  const hit = document.elementFromPoint(point.x, point.y);
  const target = hit?.closest(`[${BOARD_SLOT_ATTR}]`);
  if (target) {
    const index = Number(target.getAttribute(BOARD_SLOT_ATTR));
    if (Number.isInteger(index) && index >= 0) return { slot: index };
  }
  return hit?.closest(`[${BOARD_GRID_ATTR}]`) ? 'gap' : null;
};

/**
 * The board slot a drag at `point` targets: the slot under it; between slots, `previous`, so the
 * target only changes when the pointer enters another slot; off the board's grid, none.
 */
export const slotAt = (point: DragPoint, previous: number | null = null): number | null =>
  dragTarget(hitAt(point), previous);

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
  // A see-through element (a nav row) gets the page's surface, so the rows under it don't show.
  const background = getComputedStyle(node).backgroundColor;
  const clear = background === 'transparent' || background === 'rgba(0, 0, 0, 0)';
  Object.assign(ghost.style, {
    width: `${String(rect.width)}px`,
    height: `${String(rect.height)}px`,
    margin: '0',
    opacity: clear ? '1' : '0.94',
    boxShadow: 'var(--shadow-window)',
    borderRadius: 'var(--radius-md)',
    ...(clear ? { background: 'var(--color-surface)' } : {}),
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

/** The scrollers a drag scrolls near their edges. */
const scrollers = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>(`[${BOARD_SCROLL_ATTR}], [${DRAG_SCROLL_ATTR}]`),
];

/** One frame's edge scroll of the scroller under `point`; true when it scrolled. */
const edgeScroll = (scroller: HTMLElement, point: DragPoint): boolean => {
  const rect = scroller.getBoundingClientRect();
  if (point.x < rect.left || point.x > rect.right) return false;
  const inset = Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;
  const step = edgeScrollStep(point.y, rect.top + inset, rect.bottom);
  if (step === 0) return false;
  const before = scroller.scrollTop;
  scroller.scrollTop += step;
  return scroller.scrollTop !== before;
};

/**
 * Lets a mouse or pen drag the element onto the board's slots. A press that travels
 * `DRAG_THRESHOLD_PX` starts a drag with a ghost under the pointer, and the click that would
 * follow is swallowed; a shorter press clicks as usual. Escape cancels. Near a marked
 * scroller's top or bottom edge the drag scrolls it. Moves are followed on the window, so the
 * element may move in the page while it is dragged. With `touch`, a finger's long press
 * starts a drag too; with `handle`, a finger drags at once.
 */
export const boardDrag =
  <P extends DragPayload = BoardDragPayload>(
    options: BoardDragOptions<P>,
  ): Attachment<HTMLElement> =>
  (node) => {
    let press: { id: number; x: number; y: number } | null = null;
    /** A finger on the element: waiting out the long press, then dragging. */
    let finger: {
      id: number;
      x: number;
      y: number;
      timer: number;
      /** Held with `onHold`: what to undo when the finger then moves. */
      held: (() => void) | null;
    } | null = null;
    let active: {
      payload: P;
      ghost: HTMLElement;
      /** Where the ghost is held, from the pointer. */
      offset: DragPoint;
      point: DragPoint;
      /** The slot the drag targets. */
      slot: number | null;
      frame: number;
      userSelect: string;
    } | null = null;
    let swallowClick = false;

    const place = (drag: NonNullable<typeof active>) => {
      const x = drag.point.x - drag.offset.x;
      const y = drag.point.y - drag.offset.y;
      drag.ghost.style.transform = `translate(${String(x)}px, ${String(y)}px)`;
    };

    const target = (drag: NonNullable<typeof active>) => {
      const slot = slotAt(drag.point, drag.slot);
      if (slot === drag.slot) return;
      drag.slot = slot;
      options.onOver?.(drag.payload, slot);
    };

    const scrollFrame = () => {
      const drag = active;
      if (!drag) return;
      const scrolled = scrollers().filter((scroller) => edgeScroll(scroller, drag.point));
      if (scrolled.length > 0) {
        options.onMove?.(drag.payload, drag.point);
        target(drag);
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
      if (finger) clearTimeout(finger.timer);
      finger = null;
      unlisten();
      if (!drag) return;
      cancelAnimationFrame(drag.frame);
      drag.ghost.remove();
      document.body.style.userSelect = drag.userSelect;
      options.onEnd(drag.payload, {
        slot: cancelled ? null : slotAt(point, drag.slot),
        point,
        cancelled,
      });
    };

    /** Lifts the element, grabbed at `grab`, the pointer now at `point`. */
    const begin = (grab: DragPoint, point: DragPoint) => {
      const payload = options.payload();
      const rect = node.getBoundingClientRect();
      const drag = {
        payload,
        ghost: floating(options.lift ? liftedGhost(node, rect) : labelGhost(payload.label)),
        offset: options.lift ? { x: grab.x - rect.left, y: grab.y - rect.top } : { x: -12, y: -12 },
        point,
        slot: slotAt(point),
        frame: 0,
        userSelect: document.body.style.userSelect,
      };
      active = drag;
      document.body.append(drag.ghost);
      document.body.style.userSelect = 'none';
      window.getSelection()?.removeAllRanges();
      window.addEventListener('keydown', onKey, true);
      drag.frame = requestAnimationFrame(scrollFrame);
      swallowClick = true;
      place(drag);
      options.onStart?.(payload, point);
      options.onOver?.(payload, drag.slot);
    };

    const follow = (point: DragPoint) => {
      if (!active) return;
      active.point = point;
      place(active);
      options.onMove?.(active.payload, point);
      target(active);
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
        begin(press, point);
      }
      follow(point);
    }

    function onUp(event: PointerEvent) {
      if (press?.id !== event.pointerId) return;
      finish({ x: event.clientX, y: event.clientY }, false);
    }

    function onCancel(event: PointerEvent) {
      if (press?.id !== event.pointerId) return;
      finish({ x: event.clientX, y: event.clientY }, true);
    }

    const ignored = (target: EventTarget | null) =>
      target instanceof Element && target.closest(`[${DRAG_IGNORE_ATTR}]`) !== null;

    const onDown = (event: PointerEvent) => {
      swallowClick = false;
      const longPressOnly = event.pointerType === 'touch' && !options.handle;
      if (event.button !== 0 || longPressOnly || ignored(event.target)) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    };

    // Touch events reach the element the finger went down on even after it leaves it, so the
    // finger is followed there. The move listener is registered for the element's life, not
    // per touch: iOS Safari ignores `preventDefault` in one added after the touch started.
    const touchOf = (event: TouchEvent) =>
      finger === null
        ? undefined
        : Array.from(event.changedTouches).find((t) => t.identifier === finger?.id);

    const onTouchStart = (event: TouchEvent) => {
      swallowClick = false;
      const touch = event.changedTouches[0];
      if (active || finger || event.touches.length !== 1 || !touch || ignored(event.target)) {
        if (!active) finish({ x: 0, y: 0 }, true);
        return;
      }
      const grab = { x: touch.clientX, y: touch.clientY };
      finger = {
        id: touch.identifier,
        ...grab,
        held: null,
        timer: window.setTimeout(
          () => {
            if (!finger) return;
            if (options.onHold) {
              finger.held = options.onHold({ x: finger.x, y: finger.y });
              swallowClick = true;
            } else {
              begin(grab, { x: finger.x, y: finger.y });
            }
            // Safari has no vibration.
            if ('vibrate' in navigator) navigator.vibrate(10);
          },
          options.onHold ? (options.holdMs ?? LONG_PRESS_MS) : LONG_PRESS_MS,
        ),
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      const touch = touchOf(event);
      if (!touch || !finger) return;
      const point = { x: touch.clientX, y: touch.clientY };
      if (!active) {
        const far = Math.hypot(point.x - finger.x, point.y - finger.y) > LONG_PRESS_SLOP_PX;
        if (finger.held === null) {
          // Moving before the long press is up is a scroll.
          if (far) finish(point, true);
          return;
        }
        // Held: the page stays put, and moving on lifts the element.
        if (event.cancelable) event.preventDefault();
        if (!far) return;
        const release = finger.held;
        finger.held = null;
        release();
        begin({ x: finger.x, y: finger.y }, point);
      }
      if (event.cancelable) event.preventDefault();
      follow(point);
    };

    const onTouchEnd = (event: TouchEvent) => {
      const touch = touchOf(event);
      if (!touch) return;
      // A lifted or held element's touch is a drag or a hold, not a tap.
      if ((active || finger?.held) && event.cancelable) event.preventDefault();
      finish({ x: touch.clientX, y: touch.clientY }, false);
    };

    const onTouchCancel = (event: TouchEvent) => {
      const touch = touchOf(event);
      if (touch) finish({ x: touch.clientX, y: touch.clientY }, true);
    };

    /** A long press's context menu (Android) or callout. */
    const onContextMenu = (event: Event) => {
      if (finger) event.preventDefault();
    };

    /** A handle's drag: the page takes the finger's moves, so the browser starts no gesture. */
    const onHandleTouchMove = (event: TouchEvent) => {
      if (active && event.cancelable) event.preventDefault();
    };

    const onClick = (event: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopPropagation();
    };

    node.addEventListener('pointerdown', onDown);
    node.addEventListener('click', onClick, true);
    if (options.touch) {
      node.addEventListener('touchstart', onTouchStart, { passive: true });
      node.addEventListener('touchmove', onTouchMove, { passive: false });
      node.addEventListener('touchend', onTouchEnd);
      node.addEventListener('touchcancel', onTouchCancel);
      node.addEventListener('contextmenu', onContextMenu);
    }
    if (options.handle) {
      node.addEventListener('touchmove', onHandleTouchMove, { passive: false });
    }
    return () => {
      finish({ x: 0, y: 0 }, true);
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('click', onClick, true);
      node.removeEventListener('touchstart', onTouchStart);
      node.removeEventListener('touchmove', onTouchMove);
      node.removeEventListener('touchend', onTouchEnd);
      node.removeEventListener('touchcancel', onTouchCancel);
      node.removeEventListener('contextmenu', onContextMenu);
      node.removeEventListener('touchmove', onHandleTouchMove);
    };
  };
