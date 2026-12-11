import type { Point } from '@modelboard/shared';
import type { Attachment } from 'svelte/attachments';

export interface DragOptions {
  /** Current zoom, to turn screen movement into world movement. */
  readonly getZoom: () => number;
  readonly onStart?: () => void;
  /** Movement since the press, in world units. */
  readonly onMove: (delta: Point) => void;
  /** `moved` is false for a press that never moved past the threshold (a click or tap). */
  readonly onEnd: (moved: boolean) => void;
}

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
    let state: { pointerId: number; start: Point; zoom: number; moved: boolean } | null = null;

    const onPointerDown = (event: PointerEvent) => {
      if (state || !event.isPrimary || event.button !== 0) return;
      if (event.target instanceof Element && event.target.closest(`[${DRAG_IGNORE_ATTR}]`)) return;
      event.preventDefault();
      node.setPointerCapture(event.pointerId);
      state = {
        pointerId: event.pointerId,
        start: { x: event.clientX, y: event.clientY },
        zoom: options.getZoom(),
        moved: false,
      };
      options.onStart?.();
    };

    const onPointerMove = (event: PointerEvent) => {
      if (state?.pointerId !== event.pointerId) return;
      const dx = event.clientX - state.start.x;
      const dy = event.clientY - state.start.y;
      if (!state.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      state.moved = true;
      options.onMove({ x: dx / state.zoom, y: dy / state.zoom });
    };

    const onPointerEnd = (event: PointerEvent) => {
      if (state?.pointerId !== event.pointerId) return;
      const { moved } = state;
      state = null;
      options.onEnd(moved);
    };

    node.addEventListener('pointerdown', onPointerDown);
    node.addEventListener('pointermove', onPointerMove);
    node.addEventListener('pointerup', onPointerEnd);
    node.addEventListener('pointercancel', onPointerEnd);
    node.addEventListener('lostpointercapture', onPointerEnd);
    return () => {
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('pointermove', onPointerMove);
      node.removeEventListener('pointerup', onPointerEnd);
      node.removeEventListener('pointercancel', onPointerEnd);
      node.removeEventListener('lostpointercapture', onPointerEnd);
    };
  };
