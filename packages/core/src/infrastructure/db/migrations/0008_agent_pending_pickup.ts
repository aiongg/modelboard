import type { Kysely } from 'kysely';

/**
 * The pickup a new chat waits on until its first message: a JSON `PickupSnapshot` (the old
 * chat and its context as at pickup), or null.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').addColumn('pending_pickup', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').dropColumn('pending_pickup').execute();
}
