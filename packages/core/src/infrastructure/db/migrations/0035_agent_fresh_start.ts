import type { Kysely } from 'kysely';
import { sql } from 'kysely';

interface Row {
  id: string;
  task_id: string | null;
  parent_id: string | null;
  account: string | null;
  handoff_to: string;
  created_at: string;
}

/**
 * A chat moved to another account while its context was large starts its next conversation
 * fresh (`Agent.freshStart`): JSON, or null for none. Open chats still waiting for a handoff to
 * another account (`handoff_to`, 0034) get that account now and a fresh start from their old
 * one. Per switched tree one chat keeps its handoff: the newest open chat of a task whose parent
 * task has no such chat. `handoff_to` stays for workers on earlier releases, which select it.
 * Portable: PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').addColumn('fresh_start', 'text').execute();
  const { rows } = await sql<Row>`
    select a.id, a.task_id, t.parent_id, a.account, a.handoff_to, a.created_at
    from agents a left join tasks t on t.id = a.task_id
    where a.closed_at is null and a.handoff_to is not null
    order by a.created_at, a.id
  `.execute(db);
  const tasks = new Set(rows.flatMap((r) => (r.task_id === null ? [] : [r.task_id])));
  const main = new Map<string, string>();
  for (const row of rows) {
    if (row.task_id === null) continue;
    if (row.parent_id !== null && tasks.has(row.parent_id)) continue;
    main.set(row.task_id, row.id);
  }
  const mains = new Set(main.values());
  for (const row of rows) {
    const { account } = JSON.parse(row.handoff_to) as { account: string | null };
    const freshStart = JSON.stringify({ from: row.account, handOff: mains.has(row.id) });
    await sql`
      update agents set account = ${account}, fresh_start = ${freshStart}, handoff_to = null
      where id = ${row.id}
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').dropColumn('fresh_start').execute();
}
