import type { Kysely, RawBuilder } from 'kysely';
import { sql } from 'kysely';

/**
 * Encrypted credentials. `value` is the cipher's envelope; `key_id` names the key that sealed it.
 * A name is unique within its scope (a project, or global for a null `project_id`). Not captured
 * by the outbox: secrets never travel to paired machines.
 */
export const addSecrets = async (
  db: Kysely<unknown>,
  text: 'text' | RawBuilder<unknown>,
): Promise<void> => {
  await db.schema
    .createTable('secrets')
    .addColumn('id', text, (c) => c.primaryKey())
    .addColumn('project_id', text)
    .addColumn('name', text, (c) => c.notNull())
    .addColumn('kind', text, (c) => c.notNull())
    .addColumn('value', text, (c) => c.notNull())
    .addColumn('key_id', text, (c) => c.notNull())
    .addColumn('created_at', text, (c) => c.notNull())
    .addColumn('updated_at', text, (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex('secrets_scope_name')
    .unique()
    .on('secrets')
    .columns([sql`coalesce(project_id, '')`, 'name'])
    .execute();
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await addSecrets(db, 'text');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('secrets').execute();
}
