import type { Attachment } from 'svelte/attachments';

/** Calls `onVisible` once, the first time any part of the element is on screen. */
export const whenVisible =
  (onVisible: () => void): Attachment<HTMLElement> =>
  (node) => {
    const observer = new IntersectionObserver((records) => {
      if (!records.some((r) => r.isIntersecting)) return;
      observer.disconnect();
      onVisible();
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  };
