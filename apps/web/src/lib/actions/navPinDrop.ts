import { insertAt, type NavPinDrop } from '../core/navPins.ts';
import type { DragPoint } from './boardDrag.ts';

/** Marks the side nav's pinned group: a drop in it pins, before the nearest row. */
export const NAV_PINS_ATTR = 'data-nav-pins';

/** Marks one row of the pinned group. */
export const NAV_PIN_ATTR = 'data-nav-pin';

/** Marks the rows below the pinned group: a drop there unpins. */
export const NAV_REST_ATTR = 'data-nav-rest';

/** Where a row dropped at `point` would land in the side nav; null when not over its lists. */
export const navPinDropAt = (point: DragPoint): NavPinDrop | null => {
  const hit = document.elementFromPoint(point.x, point.y);
  const pins = hit?.closest(`[${NAV_PINS_ATTR}]`);
  if (pins) {
    const mids = Array.from(pins.querySelectorAll(`[${NAV_PIN_ATTR}]`), (row) => {
      const rect = row.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    return { kind: 'pin', at: insertAt(mids, point.y) };
  }
  return hit?.closest(`[${NAV_REST_ATTR}]`) ? { kind: 'unpin' } : null;
};
