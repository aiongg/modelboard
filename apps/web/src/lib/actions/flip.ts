import type { Rect } from '@modelboard/shared';
import { flipOffsets } from '../core/boardGrid.ts';

/** Marks an element whose moves animate; the value names it across re-renders. */
export const FLIP_KEY_ATTR = 'data-flip-key';

/** How long a moved element takes to reach its new place. */
export const FLIP_MS = 220;

const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const running = new WeakMap<Element, Animation>();

const keyed = (container: HTMLElement): HTMLElement[] => [
  ...container.querySelectorAll<HTMLElement>(`[${FLIP_KEY_ATTR}]`),
];

/** Where each keyed element inside `container` is drawn, relative to the container. */
export const measureFlip = (container: HTMLElement): Map<string, Rect> => {
  const origin = container.getBoundingClientRect();
  const boxes = new Map<string, Rect>();
  for (const el of keyed(container)) {
    const key = el.getAttribute(FLIP_KEY_ATTR);
    if (key === null) continue;
    const r = el.getBoundingClientRect();
    boxes.set(key, {
      x: r.left - origin.left,
      y: r.top - origin.top,
      width: r.width,
      height: r.height,
    });
  }
  return boxes;
};

/**
 * Animates the keyed elements in `container` from where `before` saw them to where they are
 * now (FLIP), and fades in the ones that are new. A move that interrupts a running one starts
 * from where it was drawn.
 */
export const playFlip = (container: HTMLElement, before: ReadonlyMap<string, Rect>): void => {
  if (reducedMotion()) return;
  const elements = keyed(container);
  for (const el of elements) running.get(el)?.cancel();
  const after = measureFlip(container);
  const offsets = flipOffsets(before, after);
  for (const el of elements) {
    const key = el.getAttribute(FLIP_KEY_ATTR);
    if (key === null) continue;
    const offset = offsets.get(key);
    let animation: Animation | undefined;
    if (offset) {
      animation = el.animate(
        [
          { transform: `translate(${String(offset.dx)}px, ${String(offset.dy)}px)` },
          { transform: 'none' },
        ],
        { duration: FLIP_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
      );
    } else if (before.size > 0 && !before.has(key)) {
      animation = el.animate(
        [
          { opacity: 0, transform: 'scale(0.94)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: FLIP_MS, easing: 'ease-out' },
      );
    }
    if (animation) running.set(el, animation);
  }
};
