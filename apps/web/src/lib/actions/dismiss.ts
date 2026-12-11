import type { Attachment } from 'svelte/attachments';

/**
 * Calls `onDismiss` on Escape or a press outside the element (a popover). Presses inside
 * `keep` (the button that toggles it) are left to that button.
 */
export const dismiss =
  (onDismiss: () => void, keep?: () => Element | undefined): Attachment<HTMLElement> =>
  (node) => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (!target || node.contains(target) || keep?.()?.contains(target)) return;
      onDismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onDismiss();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  };
