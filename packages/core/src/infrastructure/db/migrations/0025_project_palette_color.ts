import type { Kysely } from 'kysely';

/**
 * A project's colour from the whole palette. `color` keeps one of the first eight names, the
 * nearest to it, because releases before the palette grew read `color` and reject other names;
 * this column holds the name itself, null in rows those releases wrote. Portable: PostgreSQL runs
 * it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('projects').addColumn('palette_color', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('projects').dropColumn('palette_color').execute();
}
