import type { Point } from '@modelboard/shared';
import type { Attachment } from 'svelte/attachments';

export interface DragOptions {
  /** Current zoom, to turn screen movement into world movement. */
  readonly getZoom: () => number;
  /** `pointer` is where the press began, in client pixels. */
  readonly onStart?: (pointer: Point) => void;
  /** Movement since the press, in world units; `pointer` is the pointer in client pixels. */
  readonly onMove: (delta: Point, pointer: Point) => void;
  /**
   * `moved` is false for a press that never moved past the threshold (a click or tap);
   * `held` is true when the drag began with a long press; `cancelled` when the browser
   * took the pointer away (so the release is not a deliberate drop).
   */
  readonly onEnd: (moved: boolean, held: boolean, cancelled: boolean) => void;
  /**
   * How long a press must rest before it becomes a drag; 0 (the default) drags at once.
   * Until then the press belongs to everyone else: it can tap, pan or pinch.
   */
  readonly holdMs?: () => number;
  /** A long press just took over. */
  readonly onHold?: () => void;
}

/** Screen pixels a resting press may wander before it can no longer become a long press. */
const HOLD_SLOP = 8;

/** Descendants of a drag handle with this attribute (e.g. a delete button) don't start drags. */
export const DRAG_IGNORE_ATTR = 'data-drag-ignore';

/** Screen pixels a press may wander before it counts as a drag. */
const DRAG_THRESHOLD = 3;

/**
 * Makes the element a drag handle (window title bar, resize handle) for mouse, pen and touch
 * alike. The handle captures the pointer, so the drag continues when the pointer leaves it.
 */
export const drag =
  (options: DragOptions): Attachment<HTMLElement> =>
  (node) => {
    let state: {
      pointerId: number;
      start: Point;
      zoom: number;
      moved: boolean;
      held: boolean;
    } | null = null;
    let releaseHold: (() => void) | null = null;

    const begin = (pointerId: number, start: Point, held: boolean) => {
      node.setPointerCapture(pointerId);
      state = { pointerId, start, zoom: options.getZoom(), moved: false, held };
      options.onStart?.(start);
    };

    /** Waits for the press to rest; moving, lifting or a second finger calls it off. */
    const hold = (down: PointerEvent, ms: number) => {
      const { pointerId, pointerType, clientX, clientY, target } = down;
      const onMove = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) return;
        if (Math.hypot(event.clientX - clientX, event.clientY - clientY) > HOLD_SLOP) release();
      };
      const onEnd = (event: PointerEvent) => {
        if (event.pointerId === pointerId) release();
      };
      const onOther = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) release();
      };
      const release = () => {
        clearTimeout(timer);
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onEnd, true);
        window.removeEventListener('pointercancel', onEnd, true);
        window.removeEventListener('pointerdown', onOther, true);
        releaseHold = null;
      };
      const timer = setTimeout(() => {
        release();
        // The press is a drag from here on: taps and board panning tracking it must drop it.
        target?.dispatchEvent(
          new PointerEvent('pointercancel', { bubbles: true, pointerId, pointerType }),
        );
        if ('vibrate' in navigator) navigator.vibrate(10);
        begin(pointerId, { x: clientX, y: clientY }, true);
        options.onHold?.();
      }, ms);
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onEnd, true);
      window.addEventListener('pointercancel', onEnd, true);
      window.addEventListener('pointerdown', onOther, true);
      releaseHold = release;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (state || releaseHold || !event.isPrimary || event.button !== 0) return;
      const ignored =
        event.target instanceof Element ? event.target.closest(`[${DRAG_IGNORE_ATTR}]`) : null;
      if (ignored && ignored !== node && node.contains(ignored)) return;
      const ms = options.holdMs?.() ?? 0;
      if (ms > 0) {
        hold(event, ms);
        return;
      }
      event.preventDefault();
      begin(event.pointerId, { x: event.clientX, y: event.clientY }, false);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (state?.pointerId !== event.pointerId) return;
      const dx = event.clientX - state.start.x;
      const dy = event.clientY - state.start.y;
      if (!state.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      state.moved = true;
      options.onMove(
        { x: dx / state.zoom, y: dy / state.zoom },
        { x: event.clientX, y: event.clientY },
      );
    };

    const onPointerEnd = (event: PointerEvent) => {
      if (state?.pointerId !== event.pointerId) return;
      // A child losing the touch's implicit capture to this node is not the end of the drag.
      if (event.type === 'lostpointercapture' && event.target !== node) return;
      const { moved, held } = state;
      state = null;
      options.onEnd(moved, held, event.type !== 'pointerup');
    };

    node.addEventListener('pointerdown', onPointerDown);
    node.addEventListener('pointermove', onPointerMove);
    node.addEventListener('pointerup', onPointerEnd);
    node.addEventListener('pointercancel', onPointerEnd);
    node.addEventListener('lostpointercapture', onPointerEnd);
    return () => {
      releaseHold?.();
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('pointermove', onPointerMove);
      node.removeEventListener('pointerup', onPointerEnd);
      node.removeEventListener('pointercancel', onPointerEnd);
      node.removeEventListener('lostpointercapture', onPointerEnd);
    };
  };
