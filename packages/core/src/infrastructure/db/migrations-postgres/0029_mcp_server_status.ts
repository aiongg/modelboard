import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { addMcpServerStatus } from '../migrations/0029_mcp_server_status.ts';

export async function up(db: Kysely<unknown>): Promise<void> {
  await addMcpServerStatus(db, sql`text collate "C"`);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('mcp_server_status').execute();
}
