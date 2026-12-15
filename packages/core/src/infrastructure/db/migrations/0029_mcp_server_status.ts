import type { Kysely, RawBuilder } from 'kysely';

/**
 * The host's last connection attempt per MCP server, written by the host and read by the API.
 * Deleted with its server. Not captured by the outbox, like the servers.
 */
export const addMcpServerStatus = async (
  db: Kysely<unknown>,
  text: 'text' | RawBuilder<unknown>,
): Promise<void> => {
  await db.schema
    .createTable('mcp_server_status')
    .addColumn('server_id', text, (c) =>
      c.primaryKey().references('mcp_servers.id').onDelete('cascade'),
    )
    .addColumn('state', text, (c) => c.notNull())
    .addColumn('message', text)
    .addColumn('checked_at', text, (c) => c.notNull())
    .execute();
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await addMcpServerStatus(db, 'text');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('mcp_server_status').execute();
}
