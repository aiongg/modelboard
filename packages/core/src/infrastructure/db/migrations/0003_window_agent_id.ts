import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * Agent windows name their agent in a column, so the storage keeps an agent to one window and
 * closed chats (agents without a window) can be found with a join.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('board_items')
    .addColumn('agent_id', 'text', (c) => c.references('agents.id').onDelete('cascade'))
    .execute();

  const { rows } = await sql<{ id: string; data: string }>`
    select id, data from board_items where kind = 'agent' order by created_at, id
  `.execute(db);
  const seen = new Set<string>();
  for (const row of rows) {
    const { agentId } = JSON.parse(row.data) as { agentId: string };
    // Should an agent have two windows already, the later ones stay unlinked.
    if (seen.has(agentId)) continue;
    seen.add(agentId);
    await sql`update board_items set agent_id = ${agentId} where id = ${row.id}`.execute(db);
  }

  await db.schema
    .createIndex('board_items_agent_id')
    .on('board_items')
    .column('agent_id')
    .unique()
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex('board_items_agent_id').execute();
  await db.schema.alterTable('board_items').dropColumn('agent_id').execute();
}
