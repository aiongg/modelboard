import type { Attachment } from 'svelte/attachments';

/** Height the visual viewport may lose before we treat it as an open on-screen keyboard. */
const KEYBOARD_MIN_PX = 120;

/**
 * Pins a fixed element to the visible part of the screen. When the on-screen keyboard opens,
 * phones shrink (and on iOS scroll) the visual viewport but not the layout viewport, so the
 * element follows `visualViewport` to keep its bottom edge (a composer) above the keyboard.
 * Sets `data-keyboard` while the keyboard is open, so the bottom safe-area padding can go.
 */
export const fitVisualViewport: Attachment<HTMLElement> = (node) => {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const update = () => {
    node.style.top = `${viewport.offsetTop}px`;
    node.style.height = `${viewport.height}px`;
    const keyboard = window.innerHeight - viewport.height > KEYBOARD_MIN_PX;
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
