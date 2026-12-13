import { Board } from '@modelboard/shared';
import type { BoardId, ProjectId } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import type { BoardRepository } from '../../domain/ports.ts';
import type { BoardsTable, Database } from '../db/schema.ts';

const toEntity = (row: Selectable<BoardsTable>): Board =>
  Board.parse({
    id: row.id,
    projectId: row.project_id,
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

  async findByProject(projectId: ProjectId): Promise<Board | undefined> {
    const row = await this.db
      .selectFrom('boards')
      .selectAll()
      .where('project_id', '=', projectId)
      .executeTakeFirst();
    return row && toEntity(row);
  }

  async insert(board: Board): Promise<void> {
    await this.db
      .insertInto('boards')
      .values({
        id: board.id,
        project_id: board.projectId,
        created_at: board.createdAt,
        updated_at: board.updatedAt,
      })
      .execute();
  }
}
