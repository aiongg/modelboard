import type { Attachment } from 'svelte/attachments';

/** Height the visual viewport may lose before we treat it as an open on-screen keyboard. */
const KEYBOARD_MIN_PX = 120;

/**
 * Pins a fixed element to the visible part of the screen, keeping its bottom edge (a composer)
 * above the on-screen keyboard. Android resizes the layout viewport for the keyboard
 * (`interactive-widget` in index.html); iOS only shrinks and scrolls the visual viewport, so the
 * element follows `visualViewport`.
 * Sets `data-keyboard` while the keyboard is open, so the bottom safe-area padding can go.
 */
export const fitVisualViewport: Attachment<HTMLElement> = (node) => {
  const viewport = window.visualViewport;
  if (!viewport) return;
  // The keyboard may shrink `innerHeight` too, so compare with the tallest seen at this width.
  let width = 0;
  let tallest = 0;
  const update = () => {
    node.style.top = `${viewport.offsetTop}px`;
    node.style.height = `${viewport.height}px`;
    if (window.innerWidth !== width) {
      width = window.innerWidth;
      tallest = 0;
    }
    tallest = Math.max(tallest, window.innerHeight);
    const keyboard = tallest - viewport.height > KEYBOARD_MIN_PX;
    if (keyboard) node.dataset['keyboard'] = '';
    else delete node.dataset['keyboard'];
  };
  update();
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  return () => {
    viewport.removeEventListener('resize', update);
    viewport.removeEventListener('scroll', update);
    node.style.top = '';
    node.style.height = '';
  };
};
