import { isProjectColor, Project } from '@modelboard/shared';
import type { MachineId, ProjectColor, ProjectId } from '@modelboard/shared';
import type { ExpressionBuilder, Insertable, Kysely, Selectable } from 'kysely';
import type { ProjectRepository } from '../../domain/ports.ts';
import type { Database, ProjectsTable } from '../db/schema.ts';

type ProjectRow = Selectable<ProjectsTable> & { numbering_key: string | null };

const parseRemotes = (json: string | null): string[] => {
  if (json === null) return [];
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
};

/** What `color` holds for each name, for releases that know only the first eight (migration 0025). */
const FIRST_PALETTE_COLOR: Record<ProjectColor, ProjectColor> = {
  red: 'red',
  orange: 'orange',
  yellow: 'yellow',
  green: 'green',
  teal: 'teal',
  blue: 'blue',
  purple: 'purple',
  pink: 'pink',
  indigo: 'blue',
  cyan: 'teal',
  lime: 'green',
  gray: 'blue',
  brown: 'orange',
  slate: 'blue',
  fuchsia: 'purple',
  rose: 'pink',
};

const toEntity = (row: ProjectRow): Project =>
  Project.parse({
    id: row.id,
    path: row.path,
    open: row.open === 1,
    tabIndex: row.tab_index,
    key: row.key,
    numberingProjectId: row.numbering_project_id,
    taskKey: row.numbering_key ?? row.key,
    color: isProjectColor(row.palette_color) ? row.palette_color : row.color,
    remotes: parseRemotes(row.remotes),
    machineId: row.machine_id,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    lastOpenedAt: row.last_opened_at,
  });

const toRow = (w: Project): Insertable<ProjectsTable> => ({
  id: w.id,
  path: w.path,
  open: w.open ? 1 : 0,
  tab_index: w.tabIndex,
  key: w.key,
  numbering_project_id: w.numberingProjectId,
  color: FIRST_PALETTE_COLOR[w.color],
  palette_color: w.color,
  machine_id: w.machineId,
  deleted_at: w.deletedAt,
  created_at: w.createdAt,
  last_opened_at: w.lastOpenedAt,
});

export class KyselyProjectRepository implements ProjectRepository {
  constructor(private readonly db: Kysely<Database>) {}

  /** Projects with the key of the project that numbers their tasks, in the same query. */
  #select() {
    return this.db
      .selectFrom('projects')
      .leftJoin('projects as numbering', 'numbering.id', 'projects.numbering_project_id')
      .selectAll('projects')
      .select('numbering.key as numbering_key');
  }

  async list(): Promise<Project[]> {
    const rows = await this.#select()
      .orderBy('projects.last_opened_at', 'desc')
      .orderBy('projects.id')
      .execute();
    return rows.map(toEntity);
  }

  async findById(id: ProjectId): Promise<Project | undefined> {
    const row = await this.#select().where('projects.id', '=', id).executeTakeFirst();
    return row && toEntity(row);
  }

  async findByPath(machineId: MachineId | null, path: string): Promise<Project | undefined> {
    const row = await this.#select()
      .where('projects.path', '=', path)
      .where('projects.machine_id', machineId === null ? 'is' : '=', machineId)
      .executeTakeFirst();
    return row && toEntity(row);
  }

  /** `id`'s numbering project, else `id` itself; a subquery, so the update stays one statement. */
  #counterOf(id: ProjectId) {
    return (eb: ExpressionBuilder<Database, 'projects'>) =>
      eb.fn.coalesce(
        eb
          .selectFrom('projects as own')
          .select('own.numbering_project_id')
          .where('own.id', '=', id),
        eb.val(id),
      );
  }

  async insert(project: Project): Promise<void> {
    await this.db.insertInto('projects').values(toRow(project)).execute();
  }

  async update(project: Project): Promise<void> {
    const { id, ...fields } = toRow(project);
    await this.db.updateTable('projects').set(fields).where('id', '=', id).execute();
  }

  async setRemotes(id: ProjectId, remotes: readonly string[]): Promise<void> {
    await this.db
      .updateTable('projects')
      .set({ remotes: JSON.stringify(remotes) })
      .where('id', '=', id)
      .execute();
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
      .where('id', '=', this.#counterOf(id))
      .returning('next_task_number')
      .executeTakeFirst();
    return row && row.next_task_number - 1;
  }

  async takeSubtaskNumber(id: ProjectId): Promise<number | undefined> {
    const row = await this.db
      .updateTable('projects')
      .set((eb) => ({ next_subtask_number: eb('next_subtask_number', '+', 1) }))
      .where('id', '=', this.#counterOf(id))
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
