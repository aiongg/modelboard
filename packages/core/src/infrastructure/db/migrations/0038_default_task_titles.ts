import type { Kysely } from 'kysely';
import { sql } from 'kysely';

interface Row {
  id: string;
  /** Null for a task without chats. */
  chat_title: string | null;
}

/**
 * An open task still titled "New agent" (copied by "Make a task" from a chat not yet titled) or
 * "New task" takes the title of its first chat, when that chat has been titled. Its search
 * document takes the title too. Portable: PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const { rows } = await sql<Row>`
    select t.id, (
      select a.title from agents a where a.task_id = t.id order by a.created_at, a.id limit 1
    ) as chat_title
    from tasks t
    where t.lifecycle = 'open' and t.title in ('New agent', 'New task')
  `.execute(db);
  for (const row of rows) {
    const title = row.chat_title?.trim() ?? '';
    if (title === '' || title === 'New agent') continue;
    await sql`update tasks set title = ${title} where id = ${row.id}`.execute(db);
    await sql`
      update search_docs set title = ${title} where kind = 'task' and id = ${row.id}
    `.execute(db);
  }
}

export async function down(): Promise<void> {
  // The tasks it renamed are not told apart from others afterwards.
}
