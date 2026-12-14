import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { createMachineReplicas, dropMachineReplicas } from '../migrations/0023_machine_replicas.ts';

/** SQLite's 0023 with text that compares by bytes, as in the baseline, and an identity seq. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await createMachineReplicas(db, sql`text collate "C"`, (c) => c.generatedByDefaultAsIdentity());
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await dropMachineReplicas(db);
}
