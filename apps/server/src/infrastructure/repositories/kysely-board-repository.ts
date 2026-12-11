import { Board } from '@modelboard/shared';
import type { BoardId } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import type { BoardRepository } from '../../domain/ports.ts';
import type { BoardsTable, Database } from '../db/schema.ts';

const toEntity = (row: Selectable<BoardsTable>): Board =>
  Board.parse({
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

const toRow = (board: Board): BoardsTable => ({
  id: board.id,
  name: board.name,
  created_at: board.createdAt,
  updated_at: board.updatedAt,
});

export class KyselyBoardRepository implements BoardRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async list(): Promise<Board[]> {
    const rows = await this.db
      .selectFrom('boards')
      .selectAll()
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.map(toEntity);
  }

  async findById(id: BoardId): Promise<Board | undefined> {
    const row = await this.db
      .selectFrom('boards')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && toEntity(row);
  }

  async insert(board: Board): Promise<void> {
    await this.db.insertInto('boards').values(toRow(board)).execute();
  }
}
