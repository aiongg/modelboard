import { TaskEvent } from '@modelboard/shared';
import type { TaskEventId, TaskEventType, TaskId, Timestamp } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import type { TaskEventRepository } from '../../domain/ports.ts';
import type { Database, TaskEventsTable } from '../db/schema.ts';

/** Lines of types a later release added are left out. */
const readable = (row: Selectable<TaskEventsTable>): TaskEvent[] => {
  const parsed = TaskEvent.safeParse({
    id: row.id,
    taskId: row.task_id,
    at: row.at,
    actor: row.actor,
    type: row.type,
    payload: JSON.parse(row.payload) as unknown,
  });
  return parsed.success ? [parsed.data] : [];
};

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

  async findById(id: TaskEventId): Promise<TaskEvent | undefined> {
    const row = await this.db
      .selectFrom('task_events')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row ? readable(row)[0] : undefined;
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
    return rows.reverse().flatMap(readable);
  }

  async listSince(types: readonly TaskEventType[], since: Timestamp): Promise<TaskEvent[]> {
    if (types.length === 0) return [];
    const rows = await this.db
      .selectFrom('task_events')
      .selectAll()
      .where('type', 'in', types)
      .where('at', '>=', since)
      .orderBy('at')
      .orderBy('id')
      .execute();
    return rows.flatMap(readable);
  }

  async moveToTask(from: TaskId, to: TaskId): Promise<void> {
    await this.db
      .updateTable('task_events')
      .set({ task_id: to })
      .where('task_id', '=', from)
      .execute();
  }
}
