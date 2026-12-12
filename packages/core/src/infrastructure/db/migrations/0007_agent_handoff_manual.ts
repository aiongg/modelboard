import type { Kysely } from 'kysely';

/**
 * The `turnStartedAt` of the agent's last handoff turn the user asked for. The handoff is manual
 * when it equals `handoff_turn_started_at`: workers on an earlier release write the handoff
 * columns without this one, so the value they leave behind never matches their handoff.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('agents')
    .addColumn('handoff_manual_turn_started_at', 'text')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').dropColumn('handoff_manual_turn_started_at').execute();
}
