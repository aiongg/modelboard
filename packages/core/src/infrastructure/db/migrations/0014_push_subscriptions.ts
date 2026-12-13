import type { Kysely, RawBuilder } from 'kysely';

/** One row per browser (device) that asked for notifications. `endpoint` is the push service's URL. */
export const addPushSubscriptions = async (
  db: Kysely<unknown>,
  text: 'text' | RawBuilder<unknown>,
): Promise<void> => {
  await db.schema
    .createTable('push_subscriptions')
    .addColumn('endpoint', text, (c) => c.primaryKey())
    .addColumn('p256dh', text, (c) => c.notNull())
    .addColumn('auth', text, (c) => c.notNull())
    .addColumn('created_at', text, (c) => c.notNull())
    .execute();
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await addPushSubscriptions(db, 'text');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('push_subscriptions').execute();
}
