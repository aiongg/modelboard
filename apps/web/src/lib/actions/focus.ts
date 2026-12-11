import type { Attachment } from 'svelte/attachments';

/**
 * Focuses the element as soon as it mounts. Mount it from a user-gesture handler with
 * `flushSync()` so the focus happens inside that gesture and mobile keyboards open.
 */
export const focusOnMount: Attachment<HTMLElement> = (node) => {
  node.focus({ preventScroll: true });
};
