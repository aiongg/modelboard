import type { Attachment } from 'svelte/attachments';
import {
  rowSwipeEnd,
  rowSwipeMove,
  rowSwipeStart,
  type RowSwipe,
  type RowSwipeAction,
} from '../core/rowSwipe.ts';
import { isOverlayOpen } from './keyboard.ts';

/** How long the row takes to slide off or back. */
const SETTLE_MS = 170;

/**
 * A finger swiping the row sideways (`rowSwipeMove`): the element's `data-swipe` is `right` or
 * `left` while it slides, `data-armed` once letting go acts, and `--swipe-dx` is how far, for
 * its styles to move the row over its actions. Past the threshold the row slides off and
 * `onSwipe` runs; short of it the row slides back. The click that would follow is swallowed.
 */
export const rowSwipe =
  (onSwipe: (action: RowSwipeAction) => void): Attachment<HTMLElement> =>
  (node) => {
    let touch: { id: number; x: number; y: number; at: number; gesture: RowSwipe } | null = null;
    let swallowClick = false;
    let timer = 0;

    const paint = (gesture: RowSwipe) => {
      if (gesture.phase !== 'swipe') {
        node.removeAttribute('data-swipe');
        node.removeAttribute('data-armed');
        node.style.removeProperty('--swipe-dx');
        return;
      }
      node.setAttribute('data-swipe', gesture.dx > 0 ? 'right' : 'left');
      node.toggleAttribute('data-armed', gesture.armed);
      node.style.setProperty('--swipe-dx', `${String(gesture.dx)}px`);
    };

    /** Slides the row to `dx`, then calls `then`. */
    const settle = (dx: number, then: () => void) => {
      node.setAttribute('data-settling', '');
      node.style.setProperty('--swipe-dx', `${String(dx)}px`);
      timer = window.setTimeout(() => {
        node.removeAttribute('data-settling');
        then();
      }, SETTLE_MS);
    };

    const own = (event: TouchEvent) =>
      touch === null
        ? undefined
        : Array.from(event.changedTouches).find((t) => t.identifier === touch?.id);

    const onTouchStart = (event: TouchEvent) => {
      const first = event.changedTouches[0];
      if (touch !== null || event.touches.length !== 1 || !first || isOverlayOpen()) {
        if (touch?.gesture.phase === 'swipe') {
          settle(0, () => {
            paint({ phase: 'off' });
          });
        }
        touch = null;
        return;
      }
      swallowClick = false;
      touch = {
        id: first.identifier,
        x: first.clientX,
        y: first.clientY,
        at: event.timeStamp,
        gesture: rowSwipeStart(first.clientX, window.innerWidth),
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      const moved = own(event);
      if (!moved || !touch || touch.gesture.phase === 'off') return;
      touch.gesture = rowSwipeMove(
        touch.gesture,
        moved.clientX - touch.x,
        moved.clientY - touch.y,
        event.timeStamp - touch.at,
        node.offsetWidth,
      );
      if (touch.gesture.phase !== 'swipe') return;
      if (event.cancelable) event.preventDefault();
      paint(touch.gesture);
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (!own(event) || !touch) return;
      const { gesture } = touch;
      touch = null;
      if (gesture.phase !== 'swipe') return;
      // Browsers that send no click after a slide would leave the next tap swallowed.
      swallowClick = true;
      window.setTimeout(() => {
        swallowClick = false;
      }, 400);
      const action = rowSwipeEnd(gesture);
      if (action === null) {
        settle(0, () => {
          paint({ phase: 'off' });
        });
        return;
      }
      settle(gesture.dx > 0 ? node.offsetWidth : -node.offsetWidth, () => {
        onSwipe(action);
        paint({ phase: 'off' });
      });
    };

    const onTouchCancel = (event: TouchEvent) => {
      if (!own(event)) return;
      touch = null;
      settle(0, () => {
        paint({ phase: 'off' });
      });
    };

    const onClick = (event: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopPropagation();
    };

    node.addEventListener('touchstart', onTouchStart, { passive: true });
    node.addEventListener('touchmove', onTouchMove, { passive: false });
    node.addEventListener('touchend', onTouchEnd);
    node.addEventListener('touchcancel', onTouchCancel);
    node.addEventListener('click', onClick, true);
    return () => {
      clearTimeout(timer);
      node.removeEventListener('touchstart', onTouchStart);
      node.removeEventListener('touchmove', onTouchMove);
      node.removeEventListener('touchend', onTouchEnd);
      node.removeEventListener('touchcancel', onTouchCancel);
      node.removeEventListener('click', onClick, true);
    };
  };
