import type { ColumnDefinitionBuilder, Kysely, RawBuilder } from 'kysely';

/**
 * What the hub needs to hold every machine's rows, and a machine to send its writes to the hub.
 *
 * - `projects.machine_id`: the machine whose disk holds the folder; null for this instance.
 * - `projects.numbering_project_id`: the project whose key and counters its tasks take; null for
 *   its own.
 * - `projects.remotes`: JSON array of the folder's normalized git remotes, as last read.
 * - `outbox`: the machine's captured writes, in commit order. `seq` is never reused, so an op
 *   written after rows were acked and deleted still sorts after them. `row` is the whole row after
 *   the write, as JSON; `schema` the count of migrations the writer had run.
 * - `machine_outbox`: on the hub, the last outbox seq applied from each machine.
 */
export const createMachineReplicas = async (
  db: Kysely<unknown>,
  text: 'text' | RawBuilder<unknown>,
  seq: (c: ColumnDefinitionBuilder) => ColumnDefinitionBuilder,
): Promise<void> => {
  await db.schema.alterTable('projects').addColumn('machine_id', text).execute();
  await db.schema.alterTable('projects').addColumn('numbering_project_id', text).execute();
  await db.schema.alterTable('projects').addColumn('remotes', text).execute();
  await db.schema
    .createTable('outbox')
    .addColumn('seq', 'integer', (c) => seq(c.primaryKey()))
    .addColumn('id', text, (c) => c.notNull())
    .addColumn('tbl', text, (c) => c.notNull())
    .addColumn('op', text, (c) => c.notNull())
    .addColumn('key', text, (c) => c.notNull())
    .addColumn('row', text)
    .addColumn('schema', 'integer', (c) => c.notNull())
    .addColumn('at', text, (c) => c.notNull())
    .execute();
  await db.schema
    .createTable('machine_outbox')
    .addColumn('machine_id', text, (c) => c.primaryKey())
    .addColumn('applied_seq', 'integer', (c) => c.notNull().defaultTo(0))
    .execute();
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await createMachineReplicas(db, 'text', (c) => c.autoIncrement());
}

export const dropMachineReplicas = async (db: Kysely<unknown>): Promise<void> => {
  await db.schema.dropTable('machine_outbox').execute();
  await db.schema.dropTable('outbox').execute();
  await db.schema.alterTable('projects').dropColumn('remotes').execute();
  await db.schema.alterTable('projects').dropColumn('numbering_project_id').execute();
  await db.schema.alterTable('projects').dropColumn('machine_id').execute();
};

export async function down(db: Kysely<unknown>): Promise<void> {
  await dropMachineReplicas(db);
}
