import { Ask } from '@modelboard/shared';
import type { AskId, TaskId, Timestamp } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import type { AskRepository } from '../../domain/ports.ts';
import type { AsksTable, Database } from '../db/schema.ts';
import { consoleLogger } from './kysely-board-item-repository.ts';
import type { RepositoryLogger } from './kysely-board-item-repository.ts';

const json = (text: string | null): unknown => (text === null ? null : JSON.parse(text));
const toJson = (value: unknown): string | null => (value === null ? null : JSON.stringify(value));

const rowFields = (row: Selectable<AsksTable>) => ({
  id: row.id,
  taskId: row.task_id,
  sessionId: row.session_id,
  kind: row.kind,
  text: row.text,
  options: json(row.options),
  defaultOptionId: row.default_option_id,
  blocking: row.blocking === 1,
  whileWaiting: row.while_waiting,
  audience: row.audience,
  answer: json(row.answer),
  answeredBy: row.answered_by,
  answeredAt: row.answered_at,
  escalation: json(row.escalation),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** The columns an update writes: all but the ask's identity and creation. */
const updatable = (ask: Ask) => ({
  session_id: ask.sessionId,
  kind: ask.kind,
  text: ask.text,
  options: JSON.stringify(ask.options),
  default_option_id: ask.defaultOptionId,
  blocking: ask.blocking ? 1 : 0,
  while_waiting: ask.whileWaiting,
  audience: ask.audience,
  answer: toJson(ask.answer),
  answered_by: ask.answeredBy,
  answered_at: ask.answeredAt,
  escalation: toJson(ask.escalation),
  updated_at: ask.updatedAt,
});

const toRow = (ask: Ask): AsksTable => ({
  id: ask.id,
  task_id: ask.taskId,
  created_at: ask.createdAt,
  ...updatable(ask),
});

const reported = new Set<string>();

export class KyselyAskRepository implements AskRepository {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly logger: RepositoryLogger = consoleLogger,
  ) {}

  /** A process on an earlier release leaves out asks with values it does not know. */
  #readable(row: Selectable<AsksTable>): Ask | undefined {
    const parsed = Ask.safeParse(rowFields(row));
    if (parsed.success) return parsed.data;
    if (!reported.has(row.id)) {
      reported.add(row.id);
      this.logger.warn(
        { askId: row.id, issues: parsed.error.issues.slice(0, 3) },
        'Skipping an ask this release cannot read',
      );
    }
    return undefined;
  }

  async findById(id: AskId): Promise<Ask | undefined> {
    const row = await this.db
      .selectFrom('asks')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && this.#readable(row);
  }

  async listByTasks(taskIds: readonly TaskId[], openOnly: boolean): Promise<Ask[]> {
    if (taskIds.length === 0) return [];
    let query = this.db.selectFrom('asks').selectAll().where('task_id', 'in', taskIds);
    if (openOnly) query = query.where('answered_at', 'is', null);
    const rows = await query.orderBy('created_at').orderBy('id').execute();
    return rows.flatMap((row) => this.#readable(row) ?? []);
  }

  async insert(ask: Ask): Promise<void> {
    await this.db.insertInto('asks').values(toRow(ask)).execute();
  }

  async update(ask: Ask): Promise<void> {
    await this.db.updateTable('asks').set(updatable(ask)).where('id', '=', ask.id).execute();
  }

  async moveToTask(from: TaskId, to: TaskId, updatedAt: Timestamp): Promise<void> {
    await this.db
      .updateTable('asks')
      .set({ task_id: to, updated_at: updatedAt })
      .where('task_id', '=', from)
      .execute();
  }
}
