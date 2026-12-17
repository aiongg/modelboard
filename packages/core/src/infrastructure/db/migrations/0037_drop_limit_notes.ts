import type { Kysely } from 'kysely';
import { sql } from 'kysely';

interface Row {
  id: string;
  task_id: string | null;
  data: string;
}

/** The whole of the CLI's usage-limit message, e.g. "You've hit your weekly limit · resets …". */
const LIMIT_MESSAGE = /^You['’]ve hit your [^\n]*limit[^\n]*$/i;

/**
 * Deletes the note cards a stalled task session left whose whole text is the usage-limit error.
 * A note's text is a line of its task's search document: one such line goes per card deleted.
 * Portable: PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const { rows } = await sql<Row>`
    select id, task_id, data from board_items
    where kind = 'note' and source_session_id is not null and data like ${'%limit%'}
  `.execute(db);
  for (const row of rows) {
    const text: unknown = (JSON.parse(row.data) as { text?: unknown }).text;
    if (typeof text !== 'string' || !LIMIT_MESSAGE.test(text.trim())) continue;
    await sql`delete from board_items where id = ${row.id}`.execute(db);
    if (row.task_id === null) continue;
    const { rows: docs } = await sql<{ body: string }>`
      select body from search_docs where kind = 'task' and id = ${row.task_id}
    `.execute(db);
    const lines = docs[0]?.body.split('\n') ?? [];
    const at = lines.indexOf(text);
    if (at < 0) continue;
    lines.splice(at, 1);
    await sql`
      update search_docs set body = ${lines.join('\n')}
      where kind = 'task' and id = ${row.task_id}
    `.execute(db);
  }
}

export async function down(): Promise<void> {
  // The deleted cards held only the error text; they are not restored.
}
