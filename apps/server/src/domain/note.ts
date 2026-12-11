import { NOTE_DEFAULTS } from '@modelboard/shared';
import type {
  BoardId,
  CreateNoteInput,
  Note,
  Timestamp,
  UpdateNotePatch,
} from '@modelboard/shared';

export const buildNote = (boardId: BoardId, input: CreateNoteInput, now: Timestamp): Note => ({
  id: input.id,
  boardId,
  x: input.x,
  y: input.y,
  width: input.width ?? NOTE_DEFAULTS.width,
  height: input.height ?? NOTE_DEFAULTS.height,
  text: input.text ?? NOTE_DEFAULTS.text,
  color: input.color ?? NOTE_DEFAULTS.color,
  createdAt: now,
  updatedAt: now,
});

export const applyNotePatch = (note: Note, patch: UpdateNotePatch, now: Timestamp): Note => ({
  ...note,
  x: patch.x ?? note.x,
  y: patch.y ?? note.y,
  width: patch.width ?? note.width,
  height: patch.height ?? note.height,
  text: patch.text ?? note.text,
  color: patch.color ?? note.color,
  updatedAt: now,
});
