import type { BoardId } from '@modelboard/shared';
import { z } from 'zod';
import { clampZoom, type Viewport } from '../core/viewport.ts';
import type { ViewportStorage } from '../ports/viewportStorage.ts';

const StoredViewport = z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() });
const keyFor = (boardId: BoardId) => `modelboard:viewport:${boardId}`;

/** localStorage may be missing, full or blocked (private mode); every access is guarded. */
export const createLocalViewportStorage = (): ViewportStorage => ({
  load(boardId) {
    try {
      const raw = globalThis.localStorage.getItem(keyFor(boardId));
      if (raw === null) return null;
      const parsed = StoredViewport.safeParse(JSON.parse(raw));
      return parsed.success ? { ...parsed.data, zoom: clampZoom(parsed.data.zoom) } : null;
    } catch {
      return null;
    }
  },
  save(boardId, viewport: Viewport) {
    try {
      globalThis.localStorage.setItem(keyFor(boardId), JSON.stringify(viewport));
    } catch {
      // Storage unavailable: the viewport just isn't remembered.
    }
  },
});
