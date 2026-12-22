import type { Kysely, RawBuilder } from 'kysely';

/**
 * What the hub's host knows about chats with a large context (`HandoffGuard`): `handoff_guards`
 * holds one JSON state per agent, `settled` 1 while there is nothing to follow up;
 * `held_messages` the messages waiting for the chat that continues the agent's.
 */
export const createHandoffGuards = async (
  db: Kysely<unknown>,
  text: 'text' | RawBuilder<unknown>,
): Promise<void> => {
  await db.schema
    .createTable('handoff_guards')
    .addColumn('agent_id', text, (c) => c.primaryKey().references('agents.id').onDelete('cascade'))
    .addColumn('settled', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('state', text, (c) => c.notNull())
    .execute();
  await db.schema
    .createTable('held_messages')
    .addColumn('id', text, (c) => c.primaryKey())
    .addColumn('agent_id', text, (c) => c.notNull().references('agents.id').onDelete('cascade'))
    .addColumn('position', 'integer', (c) => c.notNull())
    .addColumn('input', text, (c) => c.notNull())
    .addColumn('created_at', text, (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex('held_messages_agent')
    .on('held_messages')
    .columns(['agent_id', 'position'])
    .execute();
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await createHandoffGuards(db, 'text');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('held_messages').execute();
  await db.schema.dropTable('handoff_guards').execute();
}
