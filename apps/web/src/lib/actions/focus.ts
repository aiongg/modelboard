import type { Attachment } from 'svelte/attachments';

/**
 * Focuses the element as soon as it mounts. Mount it from a user-gesture handler with
 * `flushSync()` so the focus happens inside that gesture and mobile keyboards open.
 */
export const focusOnMount: Attachment<HTMLElement> = (node) => {
  node.focus({ preventScroll: true });
};

/**
 * Focuses a textarea with the caret at `offset` (null: after its text), and keeps the end visible
 * while the field changes height (an on-screen keyboard opening over it) if the caret is there.
 */
export const editAt =
  (offset: number | null): Attachment<HTMLTextAreaElement> =>
  (node) => {
    const showEnd = () => {
      if (node.selectionStart === node.value.length) node.scrollTop = node.scrollHeight;
    };
    const at = offset ?? node.value.length;
    node.focus({ preventScroll: true });
    node.setSelectionRange(at, at);
    showEnd();
    const observer = new ResizeObserver(showEnd);
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  };
