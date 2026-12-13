import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { addPushSubscriptions } from '../migrations/0013_push_subscriptions.ts';

export async function up(db: Kysely<unknown>): Promise<void> {
  await addPushSubscriptions(db, sql`text collate "C"`);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('push_subscriptions').execute();
}
