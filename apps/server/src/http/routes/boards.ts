import type {
  BoardResponse,
  BoardSnapshotResponse,
  CreateNoteInput as CreateNoteInputType,
  ListBoardsResponse,
  NoteResponse,
} from '@modelboard/shared';
import { BoardId, CreateBoardInput, CreateNoteInput } from '@modelboard/shared';
import { Router } from 'express';
import type { BoardUseCases } from '../../application/boards.ts';
import type { NoteUseCases } from '../../application/notes.ts';
import { parseWith } from '../validate.ts';

export const boardsRouter = (boards: BoardUseCases, notes: NoteUseCases): Router => {
  const router = Router();

  router.get('/', async (_req, res) => {
    const response: ListBoardsResponse = { boards: await boards.listBoards() };
    res.json(response);
  });

  router.post('/', async (req, res) => {
    const input = parseWith(CreateBoardInput, req.body);
    const { board, created } = await boards.createBoard(input);
    const response: BoardResponse = { board };
    res.status(created ? 201 : 200).json(response);
  });

  router.get('/:boardId', async (req, res) => {
    const id = parseWith(BoardId, req.params.boardId);
    const response: BoardSnapshotResponse = await boards.getBoardSnapshot(id);
    res.json(response);
  });

  router.post('/:boardId/notes', async (req, res) => {
    const boardId = parseWith(BoardId, req.params.boardId);
    const input: CreateNoteInputType = parseWith(CreateNoteInput, req.body);
    const { note, created } = await notes.createNote(boardId, input);
    const response: NoteResponse = { note };
    res.status(created ? 201 : 200).json(response);
  });

  return router;
};
