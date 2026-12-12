import type { Attachment } from 'svelte/attachments';

/**
 * Calls `refresh` every `intervalMs` while the page is visible, and when the page becomes
 * visible or the window gets focus again. Does not call it on mount.
 */
export const poll =
  (refresh: () => void, intervalMs: number): Attachment =>
  () => {
    const run = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const timer = setInterval(run, intervalMs);
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', run);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', run);
    };
  };
