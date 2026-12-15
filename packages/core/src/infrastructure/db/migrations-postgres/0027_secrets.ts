import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { addSecrets } from '../migrations/0027_secrets.ts';

export async function up(db: Kysely<unknown>): Promise<void> {
  await addSecrets(db, sql`text collate "C"`);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('secrets').execute();
}
