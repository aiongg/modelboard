import type { Rect } from '@modelboard/shared';
import type { Attachment } from 'svelte/attachments';
import { clipInsets, ZOOM_MS } from '../core/zoomHandoff.ts';
import { FLIP_KEY_ATTR } from './flip.ts';

/**
 * Marks the area a task or chat view fills (header, main column and rail): it zooms in from a
 * tile and out to one.
 */
export const ZOOM_STAGE_ATTR = 'data-zoom-stage';

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

const reducedMotion = (): boolean =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const stage = (): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[${ZOOM_STAGE_ATTR}]`);

/** An element's place on screen, as a plain box. */
export const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
};

/** Grows the view on screen out of the tile it opened from, at `from` (viewport px). */
export const zoomIn = (from: Rect): void => {
  const target = stage();
  if (!target || reducedMotion()) return;
  const i = clipInsets(rectOf(target), from);
  const clip = `inset(${String(i.top)}px ${String(i.right)}px ${String(i.bottom)}px ${String(i.left)}px round 12px)`;
  target.animate(
    [
      { clipPath: clip, opacity: 0.5 },
      { clipPath: 'inset(0 0 0 0 round 0)', opacity: 1 },
    ],
    { duration: ZOOM_MS, easing: EASE },
  );
};

/**
 * Shrinks a surface the size of the view just left into the tile `to`, then rings the tile
 * once, so the eye lands where the view went.
 */
export const zoomOut = (tile: HTMLElement): void => {
  if (reducedMotion()) return;
  const target = stage();
  const from = target ? rectOf(target) : null;
  const to = rectOf(tile);
  if (from) {
    const surface = document.createElement('div');
    surface.setAttribute('aria-hidden', 'true');
    Object.assign(surface.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      zIndex: 'var(--z-overlay)',
      pointerEvents: 'none',
      background: 'var(--color-surface)',
      border: '1px solid var(--color-border)',
      boxShadow: 'var(--shadow-window)',
    });
    document.body.append(surface);
    const frame = (b: Rect, radius: number, opacity: number): Keyframe => ({
      transform: `translate(${String(b.x)}px, ${String(b.y)}px)`,
      width: `${String(b.width)}px`,
      height: `${String(b.height)}px`,
      borderRadius: `${String(radius)}px`,
      opacity,
    });
    const animation = surface.animate([frame(from, 0, 1), frame(to, 12, 0.2)], {
      duration: ZOOM_MS,
      easing: EASE,
      fill: 'forwards',
    });
    const remove = () => {
      surface.remove();
    };
    animation.onfinish = remove;
    animation.oncancel = remove;
  }
  tile.animate(
    [
      { boxShadow: '0 0 0 3px var(--color-accent)' },
      { boxShadow: '0 0 0 3px transparent' },
    ],
    { duration: 900, delay: ZOOM_MS, easing: 'ease-out' },
  );
};

/**
 * Once the board has drawn, scrolls the tile `key` (its `data-flip-key`) into view and zooms
 * out to it. Nothing when `key` is null or not on the board.
 */
export const zoomBack =
  (key: string | null): Attachment<HTMLElement> =>
  (container) => {
    if (key === null) return;
    const frame = requestAnimationFrame(() => {
      const tile = [...container.querySelectorAll<HTMLElement>(`[${FLIP_KEY_ATTR}]`)].find(
        (el) => el.getAttribute(FLIP_KEY_ATTR) === key,
      );
      if (!tile) return;
      tile.scrollIntoView({ block: 'nearest' });
      zoomOut(tile);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  };
