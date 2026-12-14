import type { TaskId, Timestamp } from '@modelboard/shared';
import type { Kysely } from 'kysely';
import { parseCovers } from '../../domain/catchup.ts';
import type { StoredCatchup } from '../../domain/catchup.ts';
import type { TaskCatchupRepository } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';
import type { KyselySearchRepository } from './kysely-search-repository.ts';

export class KyselyTaskCatchupRepository implements TaskCatchupRepository {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly search?: KyselySearchRepository,
  ) {}

  async find(taskId: TaskId): Promise<StoredCatchup | undefined> {
    return (await this.findMany([taskId]))[0];
  }

  async findMany(taskIds: readonly TaskId[]): Promise<StoredCatchup[]> {
    if (taskIds.length === 0) return [];
    const rows = await this.db
      .selectFrom('task_catchups')
      .selectAll()
      .where('task_id', 'in', [...taskIds])
      .execute();
    return rows.map((r) => ({
      taskId: r.task_id as TaskId,
      text: r.text,
      updatedAt: r.updated_at as Timestamp | null,
      updatedBy: r.updated_by,
      covers: parseCovers(r.covers),
      refreshStartedAt: r.refresh_started_at as Timestamp | null,
      refreshError: r.refresh_error,
    }));
  }

  async save(catchup: StoredCatchup): Promise<void> {
    const values = {
      task_id: catchup.taskId,
      text: catchup.text,
      updated_at: catchup.updatedAt,
      updated_by: catchup.updatedBy,
      covers: JSON.stringify(catchup.covers),
      refresh_started_at: catchup.refreshStartedAt,
      refresh_error: catchup.refreshError,
    };
    await this.db
      .insertInto('task_catchups')
      .values(values)
      .onConflict((oc) =>
        oc.column('task_id').doUpdateSet({
          text: values.text,
          updated_at: values.updated_at,
          updated_by: values.updated_by,
          covers: values.covers,
          refresh_started_at: values.refresh_started_at,
          refresh_error: values.refresh_error,
        }),
      )
      .execute();
    await this.search?.reindexTask(catchup.taskId);
  }

  async clearRefreshes(): Promise<void> {
    await this.db.updateTable('task_catchups').set({ refresh_started_at: null }).execute();
  }
}
