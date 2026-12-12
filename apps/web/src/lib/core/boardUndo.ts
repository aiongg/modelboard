import type {
  BoardItem,
  CreateBoardItemInput,
  DiffItem,
  FileItem,
  GithubItem,
  ItemId,
  ItemKind,
  NoteItem,
  Rect,
} from '@modelboard/shared';

/**
 * What an undo puts back: one gesture (a move, a drop into a slot, a resize, a divider drag), a
 * Tidy, an Arrange, an Arrange into screens, a cell's layout preset, or a closed window.
 */
export type UndoKind = 'move' | 'resize' | 'tidy' | 'arrange' | 'screens' | 'layout' | 'close';

/** The action the next `undo` reverts. `id`s grow with every action recorded on any board. */
export interface UndoTop {
  readonly id: number;
  readonly kind: UndoKind;
  /** The closed window's kind, for `close`. */
  readonly itemKind: ItemKind | null;
}

export type UndoAction =
  | { readonly kind: Exclude<UndoKind, 'close'>; readonly rects: ReadonlyMap<ItemId, Rect> }
  | {
      readonly kind: 'close';
      readonly item: BoardItem;
      /** Where the neighbours that grew into its slot were, or null. */
      readonly rects: ReadonlyMap<ItemId, Rect> | null;
    };

export type UndoEntry = UndoAction & { readonly id: number };

export const UNDO_MAX = 50;

/** `stack` with `entry` on top, keeping the newest `UNDO_MAX` entries. */
export const pushUndo = (stack: readonly UndoEntry[], entry: UndoEntry): readonly UndoEntry[] =>
  [...stack, entry].slice(-UNDO_MAX);

export const undoTopOf = (stack: readonly UndoEntry[]): UndoTop | null => {
  const top = stack.at(-1);
  if (!top) return null;
  return { id: top.id, kind: top.kind, itemKind: top.kind === 'close' ? top.item.kind : null };
};

/** The undo step a gesture from `start` to `end` makes: a resize if the size changed. */
export const gestureUndoKind = (start: Rect, end: Rect): 'move' | 'resize' | null => {
  if (end.width !== start.width || end.height !== start.height) return 'resize';
  if (end.x !== start.x || end.y !== start.y) return 'move';
  return null;
};

export const rectOf = ({ x, y, width, height }: Rect): Rect => ({ x, y, width, height });

export const sameRect = (a: Rect, b: Rect): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** The create that puts a closed window back as it was. */
export const recreateInput = (
  item: NoteItem | FileItem | GithubItem | DiffItem,
): CreateBoardItemInput => {
  const placement = { id: item.id, ...rectOf(item), z: item.z };
  switch (item.kind) {
    case 'note':
      return { ...placement, kind: 'note', data: item.data };
    case 'file':
      return { ...placement, kind: 'file', data: item.data };
    case 'github':
      return { ...placement, kind: 'github', data: item.data };
    case 'diff':
      return { ...placement, kind: 'diff', data: item.data };
  }
};
