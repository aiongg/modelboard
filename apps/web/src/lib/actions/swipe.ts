import type { Attachment } from 'svelte/attachments';
import { swipeStep, type SwipeStep } from '../core/swipe.ts';
import { isEditableTarget, isOverlayOpen } from './keyboard.ts';

/** Touches starting this close to the screen's side edges belong to the browser's back swipe. */
const EDGE_PX = 24;

/** `target` or an ancestor up to `root` scrolls sideways, e.g. a code block. */
const scrollsSideways = (target: EventTarget | null, root: HTMLElement): boolean => {
  for (
    let el = target instanceof Element ? target : null;
    el && el !== root;
    el = el.parentElement
  ) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const { overflowX } = getComputedStyle(el);
      if (overflowX === 'auto' || overflowX === 'scroll') return true;
    }
  }
  return false;
};

/**
 * Calls `onSwipe` for a quick one-finger swipe sideways across the element (`swipeStep`). It only
 * listens, with passive touch events, so scrolling keeps working. Swipes that start in a text
 * field, in something that scrolls sideways, at the screen's side edges, or while a dialog or
 * menu is open don't count, nor do those that end with text selected.
 */
export const swipe =
  (onSwipe: (step: SwipeStep) => void): Attachment<HTMLElement> =>
  (node) => {
    let start: { x: number; y: number; at: number } | null = null;

    const onTouchStart = (event: TouchEvent) => {
      start = null;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || !touch) return;
      if (touch.clientX < EDGE_PX || touch.clientX > window.innerWidth - EDGE_PX) return;
      if (isEditableTarget(event.target) || scrollsSideways(event.target, node)) return;
      if (isOverlayOpen()) return;
      start = { x: touch.clientX, y: touch.clientY, at: event.timeStamp };
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length > 1) start = null;
    };
    const onTouchEnd = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      const from = start;
      start = null;
      if (!from || !touch || event.touches.length > 0) return;
      if (window.getSelection()?.isCollapsed === false) return;
      const step = swipeStep(
        touch.clientX - from.x,
        touch.clientY - from.y,
        event.timeStamp - from.at,
      );
      if (step) onSwipe(step);
    };
    const onTouchCancel = () => {
      start = null;
    };

    node.addEventListener('touchstart', onTouchStart, { passive: true });
    node.addEventListener('touchmove', onTouchMove, { passive: true });
    node.addEventListener('touchend', onTouchEnd, { passive: true });
    node.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      node.removeEventListener('touchstart', onTouchStart);
      node.removeEventListener('touchmove', onTouchMove);
      node.removeEventListener('touchend', onTouchEnd);
      node.removeEventListener('touchcancel', onTouchCancel);
    };
  };
