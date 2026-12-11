import type { Board, BoardId, CreateBoardInput, Note } from '@modelboard/shared';
import { buildBoard } from '../domain/board.ts';
import { NotFoundError } from '../domain/errors.ts';
import type { BoardRepository, Clock, NoteRepository, TransactionRunner } from '../domain/ports.ts';

export interface BoardUseCaseDeps {
  tx: TransactionRunner;
  boards: BoardRepository;
  notes: NoteRepository;
  clock: Clock;
}

export const makeBoardUseCases = ({ tx, boards, notes, clock }: BoardUseCaseDeps) => ({
  listBoards: (): Promise<Board[]> => boards.list(),

  /** Idempotent on id: a repeated create returns the stored board. */
  createBoard: (input: CreateBoardInput): Promise<{ board: Board; created: boolean }> =>
    tx.run(async (repos) => {
      const existing = await repos.boards.findById(input.id);
      if (existing) return { board: existing, created: false };
      const board = buildBoard(input, clock.now());
      await repos.boards.insert(board);
      return { board, created: true };
    }),

  getBoardSnapshot: async (id: BoardId): Promise<{ board: Board; notes: Note[] }> => {
    const [board, boardNotes] = await Promise.all([boards.findById(id), notes.listByBoard(id)]);
    if (!board) throw new NotFoundError('board', id);
    return { board, notes: boardNotes };
  },
});

export type BoardUseCases = ReturnType<typeof makeBoardUseCases>;
