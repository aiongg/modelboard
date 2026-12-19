import type { KyselySearchRepository } from './kysely-search-repository.ts';
import { DEFAULT_TASK_TITLES, Task, TaskId, taskPath } from '@modelboard/shared';
import type { ProjectId, Timestamp } from '@modelboard/shared';
import { sql } from 'kysely';
import type { Insertable, Kysely, Selectable } from 'kysely';
import type { TaskRepository } from '../../domain/ports.ts';
import type { Database, TasksTable } from '../db/schema.ts';
import { consoleLogger } from './kysely-board-item-repository.ts';
import type { RepositoryLogger } from './kysely-board-item-repository.ts';

const json = (text: string | null): unknown => (text === null ? null : JSON.parse(text));

const rowFields = (row: Selectable<TasksTable>) => ({
  id: row.id,
  projectId: row.project_id,
  number: row.number,
  path: row.path,
  parentId: row.parent_id,
  requesterId: row.requester_id,
  rank: row.rank,
  title: row.title,
  state: row.state,
  lifecycle: row.lifecycle,
  startWhenReady: row.start_when_ready === 1,
  sessionModel: row.session_model,
  sessionEffort: row.session_effort,
  ownerReview: row.owner_review === 1,
  priority: row.priority,
  starred: row.starred === 1,
  createdBy: row.created_by,
  aliases: json(row.aliases),
  labels: json(row.labels),
  pluginData: json(row.plugin_data),
  closedBy: row.closed_by,
  closedAt: row.closed_at,
  closeSummary: row.close_summary,
  closeEvidence: json(row.close_evidence),
  review: json(row.review),
  lastTurn: json(row.last_turn),
  stall: json(row.stall),
  seenAt: row.seen_at,
  mergedInto: row.merged_into,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toJson = (value: unknown): string | null => (value === null ? null : JSON.stringify(value));

/** The columns an update writes: all but the task's identity, creation and sub-task counter. */
const updatable = (task: Task) => ({
  number: task.number,
  path: task.path,
  parent_id: task.parentId,
  requester_id: task.requesterId,
  rank: task.rank,
  title: task.title,
  state: task.state,
  lifecycle: task.lifecycle,
  start_when_ready: task.startWhenReady ? 1 : 0,
  session_model: task.sessionModel,
  session_effort: task.sessionEffort,
  owner_review: task.ownerReview ? 1 : 0,
  priority: task.priority,
  starred: task.starred ? 1 : 0,
  created_by: task.createdBy,
  aliases: JSON.stringify(task.aliases),
  labels: JSON.stringify(task.labels),
  plugin_data: JSON.stringify(task.pluginData),
  closed_by: task.closedBy,
  closed_at: task.closedAt,
  close_summary: task.closeSummary,
  close_evidence: JSON.stringify(task.closeEvidence),
  review: toJson(task.review),
  last_turn: toJson(task.lastTurn),
  stall: toJson(task.stall),
  seen_at: task.seenAt,
  merged_into: task.mergedInto,
  updated_at: task.updatedAt,
});

const toRow = (task: Task): Insertable<TasksTable> => ({
  id: task.id,
  project_id: task.projectId,
  created_at: task.createdAt,
  ...updatable(task),
});

/** Tasks already reported as unreadable in this process, so each is logged once. */
const reported = new Set<string>();

/** Deeper than any real tree; stops a walk should a loop ever get into the stored parents. */
const MAX_DEPTH = 1_000;

export class KyselyTaskRepository implements TaskRepository {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly logger: RepositoryLogger = consoleLogger,
    private readonly search?: KyselySearchRepository,
  ) {}

  /** A process on an earlier release leaves out tasks with values it does not know. */
  #readable(row: Selectable<TasksTable>): Task | undefined {
    const parsed = Task.safeParse(rowFields(row));
    if (parsed.success) return parsed.data;
    if (!reported.has(row.id)) {
      reported.add(row.id);
      this.logger.warn(
        { taskId: row.id, issues: parsed.error.issues.slice(0, 3) },
        'Skipping a task this release cannot read',
      );
    }
    return undefined;
  }

  async findById(id: TaskId): Promise<Task | undefined> {
    const row = await this.db
      .selectFrom('tasks')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && this.#readable(row);
  }

  async listStalledSince(since: Timestamp): Promise<Task[]> {
    const rows = await this.db
      .selectFrom('tasks')
      .selectAll()
      .where('lifecycle', '=', 'open')
      .where('stall', 'is not', null)
      .where('updated_at', '>=', since)
      .orderBy('updated_at')
      .execute();
    return rows.flatMap((row) => this.#readable(row) ?? []);
  }

  async findByIds(ids: readonly TaskId[]): Promise<Task[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .selectFrom('tasks')
      .selectAll()
      .where('id', 'in', ids)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.flatMap((row) => this.#readable(row) ?? []);
  }

  async listByProject(projectId: ProjectId, lifecycle: 'open' | 'closed' | 'all'): Promise<Task[]> {
    let query = this.db.selectFrom('tasks').selectAll().where('project_id', '=', projectId);
    if (lifecycle === 'open') query = query.where('lifecycle', '=', 'open');
    if (lifecycle === 'closed') query = query.where('lifecycle', '!=', 'open');
    const rows = await query.orderBy('parent_id').orderBy('rank').orderBy('number').execute();
    return rows.flatMap((row) => this.#readable(row) ?? []);
  }

  async listOpen(): Promise<Task[]> {
    const rows = await this.db
      .selectFrom('tasks')
      .selectAll()
      .where('lifecycle', '=', 'open')
      .orderBy('project_id')
      .orderBy('parent_id')
      .orderBy('rank')
      .orderBy('number')
      .execute();
    return rows.flatMap((row) => this.#readable(row) ?? []);
  }

  async listClosed(limit: number): Promise<Task[]> {
    const rows = await this.db
      .selectFrom('tasks')
      .selectAll()
      .where('lifecycle', '!=', 'open')
      .orderBy('closed_at', 'desc')
      .orderBy('id')
      .limit(limit)
      .execute();
    return rows.flatMap((row) => this.#readable(row) ?? []);
  }

  async listChildren(parentIds: readonly TaskId[]): Promise<Task[]> {
    if (parentIds.length === 0) return [];
    const rows = await this.db
      .selectFrom('tasks')
      .selectAll()
      .where('parent_id', 'in', parentIds)
      .orderBy('parent_id')
      .orderBy('rank')
      .orderBy('number')
      .execute();
    return rows.flatMap((row) => this.#readable(row) ?? []);
  }

  async listRequestedBy(requesterIds: readonly TaskId[]): Promise<Task[]> {
    if (requesterIds.length === 0) return [];
    const rows = await this.db
      .selectFrom('tasks')
      .selectAll()
      .where('requester_id', 'in', requesterIds)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.flatMap((row) => this.#readable(row) ?? []);
  }

  async descendantIds(id: TaskId): Promise<TaskId[]> {
    const { rows } = await sql<{ id: string }>`
      with recursive tree(id, depth) as (
        select id, 1 from tasks where parent_id = ${id}
        union
        select t.id, tree.depth + 1 from tasks t join tree on t.parent_id = tree.id
        where tree.depth < ${MAX_DEPTH}
      )
      select distinct id from tree
    `.execute(this.db);
    return rows.map((r) => TaskId.parse(r.id));
  }

  async ancestorIds(id: TaskId): Promise<TaskId[]> {
    const { rows } = await sql<{ id: string }>`
      with recursive up(id, parent_id, depth) as (
        select id, parent_id, 0 from tasks where id = ${id}
        union
        select t.id, t.parent_id, up.depth + 1 from tasks t join up on t.id = up.parent_id
        where up.depth < ${MAX_DEPTH}
      )
      select id from up where depth > 0 order by depth
    `.execute(this.db);
    return rows.map((r) => TaskId.parse(r.id));
  }

  async maxRank(projectId: ProjectId, parentId: TaskId | null): Promise<number | null> {
    const row = await this.db
      .selectFrom('tasks')
      .select((eb) => eb.fn.max('rank').as('max'))
      .where('project_id', '=', projectId)
      .where('parent_id', parentId === null ? 'is' : '=', parentId)
      .executeTakeFirst();
    return row?.max ?? null;
  }

  async takeChildNumber(id: TaskId): Promise<number | undefined> {
    const row = await this.db
      .updateTable('tasks')
      .set((eb) => ({ next_child_number: eb('next_child_number', '+', 1) }))
      .where('id', '=', id)
      .returning('next_child_number')
      .executeTakeFirst();
    return row && row.next_child_number - 1;
  }

  async findByKey(projectKey: string, path: string): Promise<Task[]> {
    const key = `${projectKey}-${path}`;
    const rows = await this.db
      .selectFrom('tasks')
      .innerJoin('projects', 'projects.id', 'tasks.project_id')
      .leftJoin('projects as numbering', 'numbering.id', 'projects.numbering_project_id')
      .selectAll('tasks')
      .select((eb) => eb.fn.coalesce('numbering.key', 'projects.key').as('task_key'))
      .where((eb) =>
        eb.or([
          eb.and([
            eb(eb.fn.coalesce('numbering.key', 'projects.key'), '=', projectKey),
            eb.or([
              eb('tasks.path', '=', path),
              ...(/^\d+$/.test(path)
                ? [eb.and([eb('tasks.path', 'is', null), eb('tasks.number', '=', Number(path))])]
                : []),
            ]),
          ]),
          // Paths are digits and dots, keys letters too: nothing LIKE treats specially.
          eb('tasks.aliases', 'like', `%${JSON.stringify(key)}%`),
        ]),
      )
      .orderBy('tasks.created_at')
      .execute();
    const tasks = rows.flatMap(({ task_key, ...row }) => {
      const task = this.#readable(row);
      return task ? [{ task, current: task_key === projectKey && taskPath(task) === path }] : [];
    });
    return [
      ...tasks.filter((t) => t.current).map((t) => t.task),
      ...tasks.filter((t) => !t.current).map((t) => t.task),
    ];
  }

  async insert(task: Task): Promise<void> {
    await this.db.insertInto('tasks').values(toRow(task)).execute();
    await this.search?.reindexTask(task.id);
  }

  async update(task: Task): Promise<void> {
    await this.db.updateTable('tasks').set(updatable(task)).where('id', '=', task.id).execute();
    await this.search?.reindexTask(task.id);
  }

  async setTitleIfDefault(
    id: TaskId,
    title: string,
    updatedAt: Timestamp,
  ): Promise<Task | undefined> {
    const done = await this.db
      .updateTable('tasks')
      .set({ title, updated_at: updatedAt })
      .where('id', '=', id)
      .where('title', 'in', DEFAULT_TASK_TITLES)
      .executeTakeFirst();
    if (!done.numUpdatedRows) return undefined;
    await this.search?.reindexTask(id);
    return this.findById(id);
  }
}
