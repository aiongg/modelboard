import type { Kysely } from 'kysely';
import { sql } from 'kysely';

interface Row {
  id: string;
  created_at: string;
  parent_id: string;
  task_id: string;
  role: string | null;
  parent_closed_at: string | null;
}

/**
 * A chat that picked up from a session of a task joins that task with the session's role, and
 * the session it continues is closed, as after a handoff. Matches only pickups (title ending in
 * " (cont.)") outside any task whose parent is on one. Portable: PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const { rows } = await sql<Row>`
    select c.id, c.created_at, p.id as parent_id, p.task_id, p.role,
      p.closed_at as parent_closed_at
    from agents c join agents p on p.id = c.parent_agent_id
    where c.task_id is null and p.task_id is not null and c.title like '% (cont.)'
  `.execute(db);
  for (const row of rows) {
    await sql`
      update agents set task_id = ${row.task_id}, role = ${row.role} where id = ${row.id}
    `.execute(db);
    if (row.parent_closed_at === null) {
      await sql`
        update agents set closed_at = ${row.created_at} where id = ${row.parent_id}
      `.execute(db);
    }
  }
}

export async function down(): Promise<void> {
  // The rows it moved are not told apart from other sessions afterwards.
}
