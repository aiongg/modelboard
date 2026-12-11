import type { Point } from '@modelboard/shared';
import type { Attachment } from 'svelte/attachments';

export interface NoteDragOptions {
  /** World position of the item when the drag starts. */
  readonly getOrigin: () => Point;
  /** Current zoom, to turn screen movement into world movement. */
  readonly getZoom: () => number;
  readonly onStart?: () => void;
  readonly onMove: (position: Point) => void;
  /** `moved` is false for a press that never moved the item. */
  readonly onEnd: (moved: boolean) => void;
}

/** Descendants of a drag handle with this attribute (e.g. a delete button) don't start drags. */
export const DRAG_IGNORE_ATTR = 'data-drag-ignore';

/**
 * Makes the element a drag handle for a board item, for mouse, pen and touch alike. The handle
 * captures the pointer, so the drag continues even when the pointer leaves it.
 */
export const noteDrag =
  (options: NoteDragOptions): Attachment<HTMLElement> =>
  (node) => {
    let drag: {
      pointerId: number;
      start: Point;
      origin: Point;
      zoom: number;
      moved: boolean;
    } | null = null;

    const onPointerDown = (event: PointerEvent) => {
      if (drag || !event.isPrimary || event.button !== 0) return;
      if (event.target instanceof Element && event.target.closest(`[${DRAG_IGNORE_ATTR}]`)) return;
      event.preventDefault();
      node.setPointerCapture(event.pointerId);
      drag = {
        pointerId: event.pointerId,
        start: { x: event.clientX, y: event.clientY },
        origin: options.getOrigin(),
        zoom: options.getZoom(),
        moved: false,
      };
      options.onStart?.();
    };

    const onPointerMove = (event: PointerEvent) => {
      if (drag?.pointerId !== event.pointerId) return;
      drag.moved = true;
      options.onMove({
        x: Math.round(drag.origin.x + (event.clientX - drag.start.x) / drag.zoom),
        y: Math.round(drag.origin.y + (event.clientY - drag.start.y) / drag.zoom),
      });
    };

    const onPointerEnd = (event: PointerEvent) => {
      if (drag?.pointerId !== event.pointerId) return;
      const { moved } = drag;
      drag = null;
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
