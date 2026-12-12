import type { Attachment } from 'svelte/attachments';

/**
 * Calls `refresh` every `intervalMs` while the page is visible and the element is on screen,
 * when the page becomes visible or the window gets focus again, and when the element comes
 * back on screen after missing a refresh. Does not call it on mount.
 */
export const poll =
  (refresh: () => void, intervalMs: number): Attachment<HTMLElement> =>
  (node) => {
    let onScreen = true;
    let last = Date.now();
    const run = () => {
      if (document.visibilityState !== 'visible' || !onScreen) return;
      last = Date.now();
      refresh();
    };
    const timer = setInterval(run, intervalMs);
    const observer = new IntersectionObserver((records) => {
      const record = records.at(-1);
      if (!record) return;
      onScreen = record.isIntersecting;
      if (onScreen && Date.now() - last >= intervalMs) run();
    });
    observer.observe(node);
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', run);
    return () => {
      clearInterval(timer);
      observer.disconnect();
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', run);
    };
  };
