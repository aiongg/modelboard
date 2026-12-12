import type { BoardId } from '@modelboard/shared';
import { z } from 'zod';
import { BOARD_LEVELS } from '../core/boardLevels.ts';
import { clampZoom } from '../core/viewport.ts';
import type { SavedView, ViewportStorage } from '../ports/viewportStorage.ts';

const Point = z.object({ x: z.number(), y: z.number() });
const StoredView = z.object({
  x: z.number(),
  y: z.number(),
  zoom: z.number().positive(),
  // Absent in views saved before the levels; a malformed one is dropped, not the viewport.
  levels: z
    .object({
      level: z.enum(BOARD_LEVELS),
      cell: z.object({ col: z.number().int(), row: z.number().int() }),
      scanCentre: Point.nullable(),
    })
    .optional()
    .catch(undefined),
});
const keyFor = (boardId: BoardId) => `modelboard:viewport:${boardId}`;

/** localStorage may be missing, full or blocked (private mode); every access is guarded. */
export const createLocalViewportStorage = (): ViewportStorage => ({
  load(boardId) {
    try {
      const raw = globalThis.localStorage.getItem(keyFor(boardId));
      if (raw === null) return null;
      const parsed = StoredView.safeParse(JSON.parse(raw));
      if (!parsed.success) return null;
      const { x, y, zoom, levels } = parsed.data;
      return { viewport: { x, y, zoom: clampZoom(zoom) }, levels: levels ?? null };
    } catch {
      return null;
    }
  },
  save(boardId, { viewport, levels }: SavedView) {
    try {
      globalThis.localStorage.setItem(keyFor(boardId), JSON.stringify({ ...viewport, levels }));
    } catch {
      // Storage unavailable: the view just isn't remembered.
    }
  },
});
