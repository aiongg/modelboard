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
const drawnBoxes = (container: HTMLElement): Map<string, Rect> => {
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

/** Where an element is laid out, whatever a running animation draws it at. */
const laidOut = (el: HTMLElement): string => `${String(el.offsetLeft)},${String(el.offsetTop)}`;

/** The keyed elements in a container before the DOM changes. */
export interface FlipSnapshot {
  /** Where each is drawn, moves in progress included. */
  readonly drawn: ReadonlyMap<string, Rect>;
  /** Where each is laid out. */
  readonly laid: ReadonlyMap<string, string>;
}

/** Where the keyed elements in `container` are; take it before the DOM changes. */
export const measureFlip = (container: HTMLElement): FlipSnapshot => {
  const laid = new Map<string, string>();
  for (const el of keyed(container)) {
    const key = el.getAttribute(FLIP_KEY_ATTR);
    if (key !== null) laid.set(key, laidOut(el));
  }
  return { drawn: drawnBoxes(container), laid };
};

/**
 * Animates the keyed elements in `container` that were laid out elsewhere in `before` from where
 * they were drawn to where they are now (FLIP), and fades in the ones that are new. A move that
 * interrupts a running one starts from where it was drawn; an element whose place did not change
 * keeps its running move, so re-renders that move nothing leave slides alone.
 */
export const playFlip = (container: HTMLElement, before: FlipSnapshot): void => {
  if (reducedMotion()) return;
  const elements = keyed(container).filter((el) => {
    const key = el.getAttribute(FLIP_KEY_ATTR);
    return key !== null && before.laid.get(key) !== laidOut(el);
  });
  if (elements.length === 0) return;
  for (const el of elements) running.get(el)?.cancel();
  const offsets = flipOffsets(before.drawn, drawnBoxes(container));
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
    } else if (before.laid.size > 0 && !before.laid.has(key)) {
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
