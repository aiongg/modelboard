import type { ItemId, Point, Rect } from '@modelboard/shared';

/** How long the pointer must rest over an agent window while dragging before it takes a drop. */
export const DWELL_MS = 400;

/** A window a dragged item can be dropped on. */
export interface DropCandidate {
  readonly id: ItemId;
  readonly rect: Rect;
  readonly z: number;
}

/** The agent window the pointer has been over, since when, and whether it takes a drop now. */
export interface DwellState {
  readonly targetId: ItemId | null;
  readonly since: number;
  readonly armed: boolean;
}

export const NO_DWELL: DwellState = { targetId: null, since: 0, armed: false };

const contains = (rect: Rect, point: Point): boolean =>
  point.x >= rect.x &&
  point.x < rect.x + rect.width &&
  point.y >= rect.y &&
  point.y < rect.y + rect.height;

/** The topmost candidate under the point, never the dragged item itself. */
export function hitTarget(
  point: Point,
  candidates: readonly DropCandidate[],
  draggedId: ItemId,
): ItemId | null {
  let best: DropCandidate | null = null;
  for (const c of candidates) {
    if (c.id === draggedId || !contains(c.rect, point)) continue;
    if (!best || c.z > best.z) best = c;
  }
  return best?.id ?? null;
}

/**
 * Advances the dwell for the pointer's current world position (`null` once the drag was
 * cancelled). Staying over the same window keeps `since`; any other window, or none, restarts.
 */
export function stepDwell(
  state: DwellState,
  point: Point | null,
  now: number,
  candidates: readonly DropCandidate[],
  draggedId: ItemId,
): DwellState {
  const targetId = point ? hitTarget(point, candidates, draggedId) : null;
  if (targetId === null) return NO_DWELL;
  const since = targetId === state.targetId ? state.since : now;
  return { targetId, since, armed: now - since >= DWELL_MS };
}

/** Milliseconds until a pending dwell arms; null when there is none or it is armed already. */
export function dwellRemaining(state: DwellState, now: number): number | null {
  if (state.targetId === null || state.armed) return null;
  return Math.max(0, state.since + DWELL_MS - now);
}
