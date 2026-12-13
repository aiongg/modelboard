import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * Deletes agent windows: agents are chats and task sessions, listed from their own rows. Portable
 * SQL: PostgreSQL runs it too. Workers on earlier releases look a chat's window up only to decide
 * on an automatic handoff, which they then skip; their board tools run in the agent host.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`delete from board_items where kind = 'agent'`.execute(db);
}

/** The windows are gone; going back leaves every agent without one. */
export function down(): Promise<void> {
  return Promise.resolve();
}
