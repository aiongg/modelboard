import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * When each board slot was last pinned or moved, for telling idle pins apart. Existing slots
 * count as pinned now. Portable: PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('board_slots').addColumn('pinned_at', 'text').execute();
  const now = new Date().toISOString();
  await sql`update board_slots set pinned_at = ${now}`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('board_slots').dropColumn('pinned_at').execute();
}
