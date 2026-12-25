import { TaskEvent } from '@modelboard/shared';
import type { TaskEventId, TaskEventType, TaskId, Timestamp } from '@modelboard/shared';
import { sql } from 'kysely';
import type { Kysely, Selectable } from 'kysely';
import type { HandoffFilter, TaskEventRepository } from '../../domain/ports.ts';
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

/** In a handoff's payload and in no other `session_ended` line's. */
const HANDOFF_MARK = '%"nextStep":%';

/** A LIKE pattern for `word` as it stands in stored JSON; only ASCII letters match in any case. */
const jsonPattern = (word: string): string => {
  const stored = JSON.stringify(word).slice(1, -1);
  return `%${stored.replace(/[A-Z]/g, (c) => c.toLowerCase()).replace(/[!%_]/g, '!$&')}%`;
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

  async listHandoffs({ taskId, before, words = [] }: HandoffFilter, limit: number) {
    let query = this.db
      .selectFrom('task_events')
      .selectAll()
      .where('type', '=', 'session_ended')
      .where('payload', 'like', HANDOFF_MARK);
    if (taskId !== null) query = query.where('task_id', '=', taskId);
    if (before !== undefined) query = query.where('at', '<', before);
    for (const word of words) {
      query = query.where(sql<boolean>`lower(payload) like ${jsonPattern(word)} escape '!'`);
    }
    const rows = await query.orderBy('at', 'desc').orderBy('id', 'desc').limit(limit).execute();
    return rows.flatMap(readable);
  }

  async countHandoffs(taskId: TaskId): Promise<number> {
    const row = await this.db
      .selectFrom('task_events')
      .select((eb) => eb.fn.countAll().as('count'))
      .where('task_id', '=', taskId)
      .where('type', '=', 'session_ended')
      .where('payload', 'like', HANDOFF_MARK)
      .executeTakeFirst();
    return Number(row?.count ?? 0);
  }

  async moveToTask(from: TaskId, to: TaskId): Promise<void> {
    await this.db
      .updateTable('task_events')
      .set({ task_id: to })
      .where('task_id', '=', from)
      .execute();
  }
}
