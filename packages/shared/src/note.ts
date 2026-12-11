import { z } from 'zod';
import { BoardId, NoteId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

export const NOTE_COLORS = ['yellow', 'pink', 'blue', 'green', 'purple'] as const;
export const NoteColor = z.enum(NOTE_COLORS);
export type NoteColor = z.infer<typeof NoteColor>;

export const NOTE_TEXT_MAX = 10_000;
export const NOTE_MIN_SIZE = 40;
export const NOTE_MAX_SIZE = 4_000;
export const NOTE_DEFAULTS = { width: 200, height: 200, color: 'yellow', text: '' } as const;

/** World coordinates are unbounded; zod 4 numbers already reject NaN and Infinity. */
const Coordinate = z.number();
const Dimension = z.number().min(NOTE_MIN_SIZE).max(NOTE_MAX_SIZE);

export const Note = z.object({
  id: NoteId,
  boardId: BoardId,
  x: Coordinate,
  y: Coordinate,
  width: Dimension,
  height: Dimension,
  text: z.string().max(NOTE_TEXT_MAX),
  color: NoteColor,
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Note = z.infer<typeof Note>;

/** The fields of a note a client may set. */
export const NoteFields = Note.pick({
  x: true,
  y: true,
  width: true,
  height: true,
  text: true,
  color: true,
});
export type NoteFields = z.infer<typeof NoteFields>;

export const CreateNoteInput = NoteFields.partial({
  width: true,
  height: true,
  text: true,
  color: true,
}).extend({ id: NoteId });
export type CreateNoteInput = z.infer<typeof CreateNoteInput>;

export const UpdateNotePatch = NoteFields.partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, {
    error: 'Patch must change at least one field',
  });
export type UpdateNotePatch = z.infer<typeof UpdateNotePatch>;
