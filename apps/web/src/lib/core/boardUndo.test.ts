import {
  newBoardId,
  newItemId,
  type NoteItem,
  type Timestamp,
  NOT_A_CARD,
} from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  gestureUndoKind,
  pushUndo,
  recreateInput,
  UNDO_MAX,
  undoTopOf,
  type UndoEntry,
} from './boardUndo.ts';

const at = '2026-01-01T00:00:00.000Z' as Timestamp;
const note: NoteItem = {
  id: newItemId(),
  boardId: newBoardId(),
  kind: 'note',
  ...NOT_A_CARD,
  x: 24,
  y: 48,
  width: 192,
  height: 192,
  z: 7,
  createdAt: at,
  updatedAt: at,
  data: { text: 'kept', color: 'pink' },
};

describe('gestureUndoKind', () => {
  const start = { x: 0, y: 0, width: 100, height: 100 };

  it('counts a gesture that changed the size as a resize, even if it also moved', () => {
    expect(gestureUndoKind(start, { x: 10, y: 0, width: 120, height: 100 })).toBe('resize');
    expect(gestureUndoKind(start, { x: 10, y: 5, width: 100, height: 100 })).toBe('move');
    expect(gestureUndoKind(start, { ...start })).toBeNull();
  });
});

describe('undo stack', () => {
  it('keeps the newest entries and names a closed window on top', () => {
    let stack: readonly UndoEntry[] = [];
    for (let id = 1; id <= UNDO_MAX + 2; id++) {
      stack = pushUndo(stack, { id, kind: 'tidy', rects: new Map() });
    }
    expect(stack).toHaveLength(UNDO_MAX);
    expect(stack[0]?.id).toBe(3);
    expect(undoTopOf(stack)).toEqual({ id: UNDO_MAX + 2, kind: 'tidy', itemKind: null });

    stack = pushUndo(stack, { id: 99, kind: 'close', item: note });
    expect(undoTopOf(stack)).toEqual({ id: 99, kind: 'close', itemKind: 'note' });
    expect(undoTopOf([])).toBeNull();
  });
});

describe('recreateInput', () => {
  it('creates the closed window again with its id, frame and content', () => {
    expect(recreateInput(note)).toEqual({
      id: note.id,
      kind: 'note',
      x: 24,
      y: 48,
      width: 192,
      height: 192,
      z: 7,
      data: note.data,
    });
  });
});
