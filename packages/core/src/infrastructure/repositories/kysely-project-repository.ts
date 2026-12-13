import { Project } from '@modelboard/shared';
import type { ProjectId } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import type { ProjectRepository } from '../../domain/ports.ts';
import type { Database, ProjectsTable } from '../db/schema.ts';

const toEntity = (row: Selectable<ProjectsTable>): Project =>
  Project.parse({
    id: row.id,
    path: row.path,
    open: row.open === 1,
    tabIndex: row.tab_index,
    createdAt: row.created_at,
    lastOpenedAt: row.last_opened_at,
  });

const toRow = (w: Project): ProjectsTable => ({
  id: w.id,
  path: w.path,
  open: w.open ? 1 : 0,
  tab_index: w.tabIndex,
  created_at: w.createdAt,
  last_opened_at: w.lastOpenedAt,
});

export class KyselyProjectRepository implements ProjectRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async list(): Promise<Project[]> {
    const rows = await this.db
      .selectFrom('projects')
      .selectAll()
      .orderBy('last_opened_at', 'desc')
      .orderBy('id')
      .execute();
    return rows.map(toEntity);
  }

  async findById(id: ProjectId): Promise<Project | undefined> {
    const row = await this.db
      .selectFrom('projects')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && toEntity(row);
  }

  async findByPath(path: string): Promise<Project | undefined> {
    const row = await this.db
      .selectFrom('projects')
      .selectAll()
      .where('path', '=', path)
      .executeTakeFirst();
    return row && toEntity(row);
  }

  async insert(project: Project): Promise<void> {
    await this.db.insertInto('projects').values(toRow(project)).execute();
  }

  async update(project: Project): Promise<void> {
    const { id, ...fields } = toRow(project);
    await this.db.updateTable('projects').set(fields).where('id', '=', id).execute();
  }

  async maxTabIndex(): Promise<number | null> {
    const row = await this.db
      .selectFrom('projects')
      .select((eb) => eb.fn.max('tab_index').as('max'))
      .where('open', '=', 1)
      .executeTakeFirst();
    return row?.max ?? null;
  }
}
