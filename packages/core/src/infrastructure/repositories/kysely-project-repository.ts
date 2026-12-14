import { Project } from '@modelboard/shared';
import type { MachineId, ProjectId } from '@modelboard/shared';
import type { Insertable, Kysely, Selectable } from 'kysely';
import type { ProjectRepository } from '../../domain/ports.ts';
import type { Database, ProjectsTable } from '../db/schema.ts';

const toEntity = (row: Selectable<ProjectsTable>): Project =>
  Project.parse({
    id: row.id,
    path: row.path,
    open: row.open === 1,
    tabIndex: row.tab_index,
    key: row.key,
    color: row.color,
    remotes: [],
    machineId: row.machine_id,
    createdAt: row.created_at,
    lastOpenedAt: row.last_opened_at,
  });

const toRow = (w: Project): Insertable<ProjectsTable> => ({
  id: w.id,
  path: w.path,
  open: w.open ? 1 : 0,
  tab_index: w.tabIndex,
  key: w.key,
  color: w.color,
  machine_id: w.machineId,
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

  async findByPath(machineId: MachineId | null, path: string): Promise<Project | undefined> {
    const row = await this.db
      .selectFrom('projects')
      .selectAll()
      .where('path', '=', path)
      .where('machine_id', machineId === null ? 'is' : '=', machineId)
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

  async listMissingKeys(): Promise<{ id: ProjectId; path: string }[]> {
    const rows = await this.db
      .selectFrom('projects')
      .select(['id', 'path'])
      .where((eb) => eb.or([eb('key', 'is', null), eb('color', 'is', null)]))
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.map((r) => ({ id: r.id as ProjectId, path: r.path }));
  }

  async takeTaskNumber(id: ProjectId): Promise<number | undefined> {
    // One statement, so it takes the write lock at once and two writers never read the same number.
    const row = await this.db
      .updateTable('projects')
      .set((eb) => ({ next_task_number: eb('next_task_number', '+', 1) }))
      .where('id', '=', id)
      .returning('next_task_number')
      .executeTakeFirst();
    return row && row.next_task_number - 1;
  }

  async takeSubtaskNumber(id: ProjectId): Promise<number | undefined> {
    const row = await this.db
      .updateTable('projects')
      .set((eb) => ({ next_subtask_number: eb('next_subtask_number', '+', 1) }))
      .where('id', '=', id)
      .returning('next_subtask_number')
      .executeTakeFirst();
    return row && row.next_subtask_number - 1;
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
