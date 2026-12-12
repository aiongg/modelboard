import type { BoardId } from '@modelboard/shared';
import type { LevelView } from '../core/boardLevels.ts';
import type { Viewport } from '../core/viewport.ts';

/** A board's camera on this device: the free viewport, and on large screens the level view. */
export interface SavedView {
  readonly viewport: Viewport;
  /** Null when only a viewport was ever saved. */
  readonly levels: LevelView | null;
}

/** Remembers the last view per board on this device. Best effort: may store nothing. */
export interface ViewportStorage {
  load(boardId: BoardId): SavedView | null;
  save(boardId: BoardId, view: SavedView): void;
}
