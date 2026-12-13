import type { Attachment } from 'svelte/attachments';

/** How long a press must rest to count as a long press. */
const HOLD_MS = 500;
/** Screen pixels a resting press may wander, e.g. as the finger settles. */
const HOLD_SLOP = 8;
/** After the release of a long press, how long its click may still come. */
const CLICK_GRACE_MS = 400;

/**
 * Swallows the click that ends a long press, wherever it lands: what the hold changed may have
 * moved under the finger (a row it pinned shifts the list), and the element may have been
 * rendered anew. For touch, cancelling `touchend` stops the browser's click altogether.
 */
const swallowNextClick = (): void => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onTouchEnd = (event: TouchEvent) => {
    if (event.cancelable) event.preventDefault();
  };
  const onClick = (event: MouseEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    stop();
  };
  const onRelease = () => {
    clearTimeout(timer);
    timer = setTimeout(stop, CLICK_GRACE_MS);
  };
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener('touchend', onTouchEnd, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('pointerup', onRelease, true);
    window.removeEventListener('pointercancel', onRelease, true);
  };
  window.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
  window.addEventListener('click', onClick, true);
  window.addEventListener('pointerup', onRelease, true);
  window.addEventListener('pointercancel', onRelease, true);
};

/**
 * Calls `onHold` when a press rests on the element; the click that ends that press does not
 * follow (`swallowNextClick`). A press that moves, scrolling the list, is no long press. The
 * browser's own long-press menu and text selection are turned off on the element.
 */
export const longPress =
  (onHold: () => void): Attachment<HTMLElement> =>
  (node) => {
    let press: { id: number; x: number; y: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cancel = () => {
      clearTimeout(timer);
      press = null;
    };
    const onPointerDown = (event: PointerEvent) => {
      cancel();
      if (!event.isPrimary || event.button !== 0) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY };
      timer = setTimeout(() => {
        press = null;
        swallowNextClick();
        // Safari has no vibration.
        if ('vibrate' in navigator) navigator.vibrate(10);
        onHold();
      }, HOLD_MS);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (press?.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > HOLD_SLOP) cancel();
    };
    const onContextMenu = (event: Event) => {
      event.preventDefault();
    };

    node.style.setProperty('-webkit-touch-callout', 'none');
    node.style.userSelect = 'none';
    node.addEventListener('pointerdown', onPointerDown);
    node.addEventListener('pointermove', onPointerMove);
    node.addEventListener('pointerup', cancel);
    node.addEventListener('pointercancel', cancel);
    node.addEventListener('contextmenu', onContextMenu);
    return () => {
      cancel();
      node.style.removeProperty('-webkit-touch-callout');
      node.style.userSelect = '';
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('pointermove', onPointerMove);
      node.removeEventListener('pointerup', cancel);
      node.removeEventListener('pointercancel', cancel);
      node.removeEventListener('contextmenu', onContextMenu);
    };
  };
