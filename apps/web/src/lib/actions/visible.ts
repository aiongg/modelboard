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

/** Calls `onChange` whenever the element comes on screen or leaves it. */
export const onVisibility =
  (onChange: (visible: boolean) => void): Attachment<HTMLElement> =>
  (node) => {
    const observer = new IntersectionObserver((records) => {
      const last = records.at(-1);
      if (last) onChange(last.isIntersecting);
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  };
