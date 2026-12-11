import type { Attachment } from 'svelte/attachments';

/**
 * Calls `onEscape` for Escape pressed inside the element, or anywhere with `global`. Skips
 * presses that belong to something else: a text input, an open popover or a dialog. When
 * `onEscape` returns true it handled the press, which no one else should act on.
 */
export const escape =
  (onEscape: () => boolean, global: boolean): Attachment<HTMLElement> =>
  (node) => {
    // Capture: runs before a popover's own Escape handler can remove it.
    const target: HTMLElement | Window = global ? window : node;
    const onKeyDown = (event: Event) => {
      if (!(event instanceof KeyboardEvent) || event.key !== 'Escape') return;
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.target instanceof HTMLInputElement) return;
      if (node.querySelector('[role="dialog"]') || document.querySelector('dialog[open]')) return;
      if (onEscape()) event.preventDefault();
    };
    target.addEventListener('keydown', onKeyDown, true);
    return () => {
      target.removeEventListener('keydown', onKeyDown, true);
    };
  };
