import type { Kysely, RawBuilder } from 'kysely';
import { sql } from 'kysely';

/**
 * MCP servers the agents can use. `args`, `env` and `headers` are JSON text; env and header values
 * are literals or `{ "secret": "<name>" }` references, so the table never holds a credential. A
 * name is unique within its scope (a project, or global for a null `project_id`). Not captured by
 * the outbox: servers are configured per machine.
 */
export const addMcpServers = async (
  db: Kysely<unknown>,
  text: 'text' | RawBuilder<unknown>,
): Promise<void> => {
  await db.schema
    .createTable('mcp_servers')
    .addColumn('id', text, (c) => c.primaryKey())
    .addColumn('project_id', text)
    .addColumn('name', text, (c) => c.notNull())
    .addColumn('transport', text, (c) => c.notNull())
    .addColumn('command', text)
    .addColumn('args', text, (c) => c.notNull())
    .addColumn('url', text)
    .addColumn('env', text, (c) => c.notNull())
    .addColumn('headers', text, (c) => c.notNull())
    .addColumn('auth', text, (c) => c.notNull())
    .addColumn('oauth_secret_id', text)
    .addColumn('enabled', 'integer', (c) => c.notNull())
    .addColumn('created_at', text, (c) => c.notNull())
    .addColumn('updated_at', text, (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex('mcp_servers_scope_name')
    .unique()
    .on('mcp_servers')
    .columns([sql`coalesce(project_id, '')`, 'name'])
    .execute();
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await addMcpServers(db, 'text');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('mcp_servers').execute();
}
