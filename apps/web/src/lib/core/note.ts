import type { BoardId, ItemId, NoteColor, Timestamp } from '@modelboard/shared';

/** A note board item, flattened for the board UI: `data.text` and `data.color` become fields. */
export interface Note {
  readonly id: ItemId;
  readonly boardId: BoardId;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly text: string;
  readonly color: NoteColor;
  readonly createdAt: Timestamp;
  readonly updatedAt: Timestamp;
}

export type NoteFields = Pick<Note, 'x' | 'y' | 'width' | 'height' | 'text' | 'color'>;

export type CreateNoteInput = Pick<Note, 'id' | 'x' | 'y'> &
  Partial<Pick<Note, 'width' | 'height' | 'text' | 'color'>>;

export type UpdateNotePatch = Partial<NoteFields>;
