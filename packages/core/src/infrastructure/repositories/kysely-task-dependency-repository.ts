import { TaskDependency } from '@modelboard/shared';
import type { TaskId } from '@modelboard/shared';
import type { Kysely } from 'kysely';
import type { TaskDependencyRepository } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

export class KyselyTaskDependencyRepository implements TaskDependencyRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async listByTasks(taskIds: readonly TaskId[]): Promise<TaskDependency[]> {
    if (taskIds.length === 0) return [];
    const rows = await this.db
      .selectFrom('task_dependencies')
      .selectAll()
      .where('task_id', 'in', taskIds)
      .orderBy('task_id')
      .orderBy('created_at')
      .orderBy('depends_on_id')
      .execute();
    return rows.map((row) =>
      TaskDependency.parse({
        taskId: row.task_id,
        dependsOnId: row.depends_on_id,
        createdAt: row.created_at,
      }),
    );
  }
  async listDependents(taskIds: readonly TaskId[]): Promise<TaskDependency[]> {
    if (taskIds.length === 0) return [];
    const rows = await this.db
      .selectFrom('task_dependencies')
      .selectAll()
      .where('depends_on_id', 'in', taskIds)
      .orderBy('task_id')
      .orderBy('created_at')
      .orderBy('depends_on_id')
      .execute();
    return rows.map((row) =>
      TaskDependency.parse({
        taskId: row.task_id,
        dependsOnId: row.depends_on_id,
        createdAt: row.created_at,
      }),
    );
  }

  async replace(taskId: TaskId, dependencies: readonly TaskDependency[]): Promise<void> {
    await this.db.deleteFrom('task_dependencies').where('task_id', '=', taskId).execute();
    if (dependencies.length === 0) return;
    await this.db
      .insertInto('task_dependencies')
      .values(
        dependencies.map((d) => ({
          task_id: d.taskId,
          depends_on_id: d.dependsOnId,
          created_at: d.createdAt,
        })),
      )
      .execute();
  }
}
