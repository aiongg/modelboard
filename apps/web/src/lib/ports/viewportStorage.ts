import type { BoardId } from '@modelboard/shared';
import type { Viewport } from '../core/viewport.ts';

/** Remembers the last viewport per board on this device. Best effort: may store nothing. */
export interface ViewportStorage {
  load(boardId: BoardId): Viewport | null;
  save(boardId: BoardId, viewport: Viewport): void;
}
