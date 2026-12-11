import type { Animate } from '../ports/animator.ts';

/** Frame by frame; jumps to the end under prefers-reduced-motion. */
export const animate: Animate = (durationMs, onProgress) => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    onProgress(1);
    return () => undefined;
  }
  const start = performance.now();
  let frame = 0;
  const step = (now: number) => {
    const progress = Math.min(1, Math.max(0, now - start) / durationMs);
    onProgress(progress);
    if (progress < 1) frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(frame);
  };
};
