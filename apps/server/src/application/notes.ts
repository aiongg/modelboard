import type { BoardId, CreateNoteInput, Note, NoteId, UpdateNotePatch } from '@modelboard/shared';
import { ConflictError, NotFoundError } from '../domain/errors.ts';
import { applyNotePatch, buildNote } from '../domain/note.ts';
import type { Clock, NoteRepository, TransactionRunner } from '../domain/ports.ts';

export interface NoteUseCaseDeps {
  tx: TransactionRunner;
  notes: NoteRepository;
  clock: Clock;
}

export const makeNoteUseCases = ({ tx, notes, clock }: NoteUseCaseDeps) => ({
  /** Idempotent on id within a board; the same id on another board is a conflict. */
  createNote: (
    boardId: BoardId,
    input: CreateNoteInput,
  ): Promise<{ note: Note; created: boolean }> =>
    tx.run(async (repos) => {
      const [board, existing] = await Promise.all([
        repos.boards.findById(boardId),
        repos.notes.findById(input.id),
      ]);
      if (existing) {
        if (existing.boardId !== boardId) {
          throw new ConflictError('note', input.id, 'id already used on another board');
        }
        return { note: existing, created: false };
      }
      if (!board) throw new NotFoundError('board', boardId);
      const note = buildNote(boardId, input, clock.now());
      await repos.notes.insert(note);
      return { note, created: true };
    }),

  updateNote: (id: NoteId, patch: UpdateNotePatch): Promise<Note> =>
    tx.run(async (repos) => {
      const existing = await repos.notes.findById(id);
      if (!existing) throw new NotFoundError('note', id);
      const note = applyNotePatch(existing, patch, clock.now());
      await repos.notes.update(note);
      return note;
    }),

  deleteNote: (id: NoteId): Promise<void> => notes.delete(id),
});

export type NoteUseCases = ReturnType<typeof makeNoteUseCases>;
