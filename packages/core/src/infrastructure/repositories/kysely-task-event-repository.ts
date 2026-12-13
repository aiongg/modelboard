import { TaskEvent } from '@modelboard/shared';
import type { TaskId } from '@modelboard/shared';
import type { Kysely } from 'kysely';
import type { TaskEventRepository } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

export class KyselyTaskEventRepository implements TaskEventRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async insert(event: TaskEvent): Promise<void> {
    await this.db
      .insertInto('task_events')
      .values({
        id: event.id,
        task_id: event.taskId,
        at: event.at,
        actor: event.actor,
        type: event.type,
        payload: JSON.stringify(event.payload),
      })
      .execute();
  }

  async listByTask(taskId: TaskId, limit: number): Promise<TaskEvent[]> {
    const rows = await this.db
      .selectFrom('task_events')
      .selectAll()
      .where('task_id', '=', taskId)
      .orderBy('at', 'desc')
      .orderBy('id', 'desc')
      .limit(limit)
      .execute();
    // Lines of types a later release added are left out.
    return rows.reverse().flatMap((row) => {
      const parsed = TaskEvent.safeParse({
        id: row.id,
        taskId: row.task_id,
        at: row.at,
        actor: row.actor,
        type: row.type,
        payload: JSON.parse(row.payload) as unknown,
      });
      return parsed.success ? [parsed.data] : [];
    });
  }
}
