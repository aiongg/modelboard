import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * Gives agents a closed state and deletes agent windows: agents are chats and task sessions,
 * listed from their own rows, and a chat the owner is done with is closed. A chat whose window
 * had been closed is closed as of now. Portable SQL: PostgreSQL runs it too.
 *
 * Workers on earlier releases read agents by named columns and insert them without
 * `closed_at`, which defaults to null (open). They look a chat's window up only to decide on an
 * automatic handoff, which they then skip; their board tools run in the agent host.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').addColumn('closed_at', 'text').execute();
  const now = new Date().toISOString();
  await sql`
    update agents set closed_at = ${now}
    where task_id is null
      and not exists (select 1 from board_items w where w.kind = 'agent' and w.agent_id = agents.id)
  `.execute(db);
  await sql`delete from board_items where kind = 'agent'`.execute(db);
}

/** The windows are gone; going back leaves every agent without one. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').dropColumn('closed_at').execute();
}
