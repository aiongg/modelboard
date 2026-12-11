import type { NoteResponse } from '@modelboard/shared';
import { NoteId, UpdateNotePatch } from '@modelboard/shared';
import { Router } from 'express';
import type { NoteUseCases } from '../../application/notes.ts';
import { parseWith } from '../validate.ts';

export const notesRouter = (notes: NoteUseCases): Router => {
  const router = Router();

  router.patch('/:noteId', async (req, res) => {
    const id = parseWith(NoteId, req.params.noteId);
    const patch = parseWith(UpdateNotePatch, req.body);
    const response: NoteResponse = { note: await notes.updateNote(id, patch) };
    res.json(response);
  });

  router.delete('/:noteId', async (req, res) => {
    await notes.deleteNote(parseWith(NoteId, req.params.noteId));
    res.status(204).end();
  });

  return router;
};
