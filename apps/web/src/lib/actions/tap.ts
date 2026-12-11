import type { Attachment } from 'svelte/attachments';

/** Screen pixels a press may wander and still count as a tap. */
const TAP_SLOP = 8;
const TAP_MAX_MS = 600;

/**
 * Calls `onTap` for a short press that didn't move and wasn't part of a multi-finger gesture,
 * so dragging or pinching over the element never counts. It only listens: other handlers on
 * the element (window drag, board pan) still see every event.
 */
export const tap =
  (onTap: () => void): Attachment<HTMLElement> =>
  (node) => {
    const down = new Set<number>();
    let press: { id: number; x: number; y: number; at: number } | null = null;

    const onPointerDown = (event: PointerEvent) => {
      down.add(event.pointerId);
      press =
        down.size === 1 && event.button === 0
          ? { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp }
          : null;
    };
    const onPointerMove = (event: PointerEvent) => {
      if (press?.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP) press = null;
    };
    const onPointerUp = (event: PointerEvent) => {
      down.delete(event.pointerId);
      if (press?.id !== event.pointerId) return;
      const quick = event.timeStamp - press.at <= TAP_MAX_MS;
      press = null;
      if (quick) onTap();
    };
    const onPointerCancel = (event: PointerEvent) => {
      down.delete(event.pointerId);
      press = null;
    };

    node.addEventListener('pointerdown', onPointerDown);
    node.addEventListener('pointermove', onPointerMove);
    node.addEventListener('pointerup', onPointerUp);
    node.addEventListener('pointercancel', onPointerCancel);
    return () => {
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('pointermove', onPointerMove);
      node.removeEventListener('pointerup', onPointerUp);
      node.removeEventListener('pointercancel', onPointerCancel);
    };
  };
