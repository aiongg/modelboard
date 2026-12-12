import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * The schema SQLite has after its migrations 0001-0008, in the types `schema.ts` reads:
 * - text compares and sorts by bytes (collation "C"), as SQLite's default BINARY does;
 * - flags are integers (0/1), timestamps ISO text, JSON text;
 * - SQLite's REAL is 8 bytes, so double precision; its INTEGER is 64 bits, so bigint where a value
 *   can pass 2^31 (token counts), which the driver returns as a number.
 */
const text = sql`text collate "C"`;
const real = 'double precision';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('workspaces')
    .addColumn('id', text, (c) => c.primaryKey())
    .addColumn('path', text, (c) => c.notNull().unique())
    .addColumn('open', 'integer', (c) => c.notNull())
    .addColumn('tab_index', 'integer')
    .addColumn('created_at', text, (c) => c.notNull())
    .addColumn('last_opened_at', text, (c) => c.notNull())
    .execute();

  await db.schema
    .createTable('boards')
    .addColumn('id', text, (c) => c.primaryKey())
    .addColumn('workspace_id', text, (c) =>
      c.notNull().unique().references('workspaces.id').onDelete('cascade'),
    )
    .addColumn('created_at', text, (c) => c.notNull())
    .addColumn('updated_at', text, (c) => c.notNull())
    .execute();

  await db.schema
    .createTable('agents')
    .addColumn('id', text, (c) => c.primaryKey())
    .addColumn('workspace_id', text, (c) =>
      c.notNull().references('workspaces.id').onDelete('cascade'),
    )
    .addColumn('title', text, (c) => c.notNull())
    .addColumn('model', text, (c) => c.notNull())
    .addColumn('effort', text, (c) => c.notNull())
    .addColumn('account', text)
    .addColumn('parent_agent_id', text, (c) => c.references('agents.id').onDelete('set null'))
    .addColumn('claude_session_id', text)
    .addColumn('status', text, (c) => c.notNull())
    .addColumn('last_activity_at', text)
    .addColumn('input_tokens', 'bigint', (c) => c.notNull())
    .addColumn('output_tokens', 'bigint', (c) => c.notNull())
    .addColumn('cache_read_tokens', 'bigint', (c) => c.notNull())
    .addColumn('cache_write_tokens', 'bigint', (c) => c.notNull())
    .addColumn('cost_usd', real, (c) => c.notNull())
    .addColumn('context_used_tokens', 'bigint')
    .addColumn('context_max_tokens', 'bigint')
    .addColumn('created_at', text, (c) => c.notNull())
    .addColumn('updated_at', text, (c) => c.notNull())
    .addColumn('turn_started_at', text)
    .addColumn('handoff_turn_started_at', text)
    .addColumn('handoff_after_activity_at', text)
    .addColumn('handoff_manual_turn_started_at', text)
    .addColumn('pending_pickup', text)
    .execute();
  await db.schema
    .createIndex('agents_workspace_id_created_at')
    .on('agents')
    .columns(['workspace_id', 'created_at'])
    .execute();

  await db.schema
    .createTable('board_items')
    .addColumn('id', text, (c) => c.primaryKey())
    .addColumn('board_id', text, (c) => c.notNull().references('boards.id').onDelete('cascade'))
    .addColumn('kind', text, (c) => c.notNull())
    .addColumn('x', real, (c) => c.notNull())
    .addColumn('y', real, (c) => c.notNull())
    .addColumn('width', real, (c) => c.notNull())
    .addColumn('height', real, (c) => c.notNull())
    .addColumn('z', 'integer', (c) => c.notNull())
    .addColumn('data', text, (c) => c.notNull())
    .addColumn('created_at', text, (c) => c.notNull())
    .addColumn('updated_at', text, (c) => c.notNull())
    .addColumn('agent_id', text, (c) => c.references('agents.id').onDelete('cascade'))
    .execute();
  await db.schema
    .createIndex('board_items_board_id')
    .on('board_items')
    .column('board_id')
    .execute();
  await db.schema
    .createIndex('board_items_agent_id')
    .on('board_items')
    .column('agent_id')
    .unique()
    .execute();

  await db.schema
    .createTable('agent_entries')
    .addColumn('id', text, (c) => c.primaryKey())
    .addColumn('agent_id', text, (c) => c.notNull().references('agents.id').onDelete('cascade'))
    .addColumn('seq', 'integer', (c) => c.notNull())
    .addColumn('kind', text, (c) => c.notNull())
    .addColumn('data', text, (c) => c.notNull())
    .addColumn('created_at', text, (c) => c.notNull())
    .addUniqueConstraint('agent_entries_agent_id_seq', ['agent_id', 'seq'])
    .execute();

  await db.schema
    .createTable('settings')
    .addColumn('key', text, (c) => c.primaryKey())
    .addColumn('value', text, (c) => c.notNull())
    .execute();

  await db.schema
    .createTable('agent_sessions')
    .addColumn('agent_id', text, (c) => c.notNull().references('agents.id').onDelete('cascade'))
    .addColumn('ordinal', 'integer', (c) => c.notNull())
    .addColumn('claude_session_id', text, (c) => c.notNull())
    .addColumn('config_dir', text)
    .addColumn('created_at', text, (c) => c.notNull())
    .addPrimaryKeyConstraint('agent_sessions_pk', ['agent_id', 'ordinal'])
    .addUniqueConstraint('agent_sessions_agent_id_claude_session_id', [
      'agent_id',
      'claude_session_id',
    ])
    .execute();

  await db.schema
    .createTable('agent_marks')
    .addColumn('id', text, (c) => c.primaryKey())
    .addColumn('agent_id', text, (c) => c.notNull().references('agents.id').onDelete('cascade'))
    .addColumn('seq', 'integer', (c) => c.notNull())
    .addColumn('kind', text, (c) => c.notNull())
    .addColumn('session_ordinal', 'integer')
    .addColumn('after_entry_id', text)
    .addColumn('claude_uuid', text)
    .addColumn('block_index', 'integer')
    .addColumn('data', text, (c) => c.notNull())
    .addColumn('created_at', text, (c) => c.notNull())
    .addUniqueConstraint('agent_marks_agent_id_seq', ['agent_id', 'seq'])
    .execute();
  await db.schema
    .createIndex('agent_marks_agent_id_claude_uuid')
    .on('agent_marks')
    .columns(['agent_id', 'claude_uuid'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    'agent_marks',
    'agent_sessions',
    'settings',
    'agent_entries',
    'board_items',
    'agents',
    'boards',
    'workspaces',
  ]) {
    await db.schema.dropTable(table).execute();
  }
}
