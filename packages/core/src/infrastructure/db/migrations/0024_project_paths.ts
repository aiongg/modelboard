import { sql } from 'kysely';
import type { Kysely } from 'kysely';

/**
 * A folder is one project per computer: the same path on two machines is two projects. The
 * unique index on `path` becomes one on `(coalesce(machine_id, ''), path)`.
 *
 * SQLite declared the constraint inline, so the table is rebuilt. `runMigrations` runs this
 * migration with foreign keys off (see `MIGRATIONS_WITHOUT_FOREIGN_KEYS` in `migrate.ts`), because dropping
 * `projects` with them on would cascade into boards, agents and tasks.
 */
export const MACHINE_PATH_INDEX = 'projects_machine_path';

export const createIndex = async (db: Kysely<unknown>): Promise<void> => {
  await sql`create unique index ${sql.id(MACHINE_PATH_INDEX)} on projects (coalesce(machine_id, ''), path)`.execute(
    db,
  );
};

export const dropIndex = async (db: Kysely<unknown>): Promise<void> => {
  await sql`drop index ${sql.id(MACHINE_PATH_INDEX)}`.execute(db);
};

export const violationCount = async (db: Kysely<unknown>): Promise<number> =>
  (await sql`pragma foreign_key_check`.execute(db)).rows.length;

const COLUMNS =
  'id, path, open, tab_index, created_at, last_opened_at, key, color, next_task_number, next_subtask_number, machine_id, numbering_project_id, remotes';

export const rebuildProjects = async (db: Kysely<unknown>, unique: boolean): Promise<void> => {
  const { rows } = await sql<{ foreign_keys: number }>`pragma foreign_keys`.execute(db);
  if (rows[0]?.foreign_keys !== 0) {
    throw new Error('Rebuilding projects needs foreign keys off');
  }
  const before = await violationCount(db);
  // A view of `projects` makes the rename below fail while `projects` is gone.
  await sql`drop view workspaces`.execute(db);
  await sql`
    create table projects_new (
      "id" text primary key,
      "path" text not null ${sql.raw(unique ? 'unique' : '')},
      "open" integer not null,
      "tab_index" integer,
      "created_at" text not null,
      "last_opened_at" text not null,
      "key" text,
      "color" text,
      "next_task_number" integer default 1 not null,
      "next_subtask_number" integer default 1000000 not null,
      "machine_id" text,
      "numbering_project_id" text,
      "remotes" text
    )
  `.execute(db);
  await sql`insert into projects_new (${sql.raw(COLUMNS)}) select ${sql.raw(COLUMNS)} from projects`.execute(
    db,
  );
  await sql`drop table projects`.execute(db);
  await sql`alter table projects_new rename to projects`.execute(db);
  await sql`create unique index "projects_key" on "projects" ("key")`.execute(db);
  await sql`create view "workspaces" as select * from projects`.execute(db);
  if ((await violationCount(db)) > before)
    throw new Error('Rebuilding projects broke a foreign key');
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await rebuildProjects(db, false);
  await createIndex(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await dropIndex(db);
  await rebuildProjects(db, true);
}
