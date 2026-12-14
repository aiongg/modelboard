import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * A task has several open chats, and a session that handed off is closed. Until now a task had
 * one live session, its newest open one: every older open session is closed as of the start of
 * the next one. Task sessions were titled "<key> <task title>": the key goes. Portable:
 * PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    update agents
    set closed_at = (
      select min(later.created_at) from agents later
      where later.task_id = agents.task_id and later.created_at > agents.created_at
    )
    where task_id is not null
      and closed_at is null
      and exists (
        select 1 from agents later
        where later.task_id = agents.task_id
          and later.closed_at is null
          and later.created_at > agents.created_at
      )
  `.execute(db);

  const { rows } = await sql<{ id: string; title: string; key: string; number: number }>`
    select agents.id, agents.title, projects.key, tasks.number
    from agents
    join tasks on tasks.id = agents.task_id
    join projects on projects.id = tasks.project_id
  `.execute(db);
  for (const row of rows) {
    const prefix = `${row.key}-${String(row.number)} `;
    const title = row.title.startsWith(prefix) ? row.title.slice(prefix.length).trim() : '';
    if (title === '') continue;
    await sql`update agents set title = ${title} where id = ${row.id}`.execute(db);
  }
}

/** Closed sessions and titles stay: an earlier release reads them as they are. */
export async function down(): Promise<void> {
  // Nothing to undo.
}
