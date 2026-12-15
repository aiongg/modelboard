import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { addMcpServers } from '../migrations/0028_mcp_servers.ts';

export async function up(db: Kysely<unknown>): Promise<void> {
  await addMcpServers(db, sql`text collate "C"`);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('mcp_servers').execute();
}
