import { Board } from '@modelboard/shared';
import type { BoardId, WorkspaceId } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import type { BoardRepository } from '../../domain/ports.ts';
import type { BoardsTable, Database } from '../db/schema.ts';

const toEntity = (row: Selectable<BoardsTable>): Board =>
  Board.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

export class KyselyBoardRepository implements BoardRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async findById(id: BoardId): Promise<Board | undefined> {
    const row = await this.db
      .selectFrom('boards')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && toEntity(row);
  }

  async findByWorkspace(workspaceId: WorkspaceId): Promise<Board | undefined> {
    const row = await this.db
      .selectFrom('boards')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();
    return row && toEntity(row);
  }

  async insert(board: Board): Promise<void> {
    await this.db
      .insertInto('boards')
      .values({
        id: board.id,
        workspace_id: board.workspaceId,
        created_at: board.createdAt,
        updated_at: board.updatedAt,
      })
      .execute();
  }
}
