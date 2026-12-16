import type { Kysely } from 'kysely';
import { sql } from 'kysely';

const ALL = '{"kind":"all"}';

interface Row {
  id: string;
  name: string;
  project_id: string | null;
}

/**
 * A server's scope becomes JSON in `scope`: `{"kind":"all"}`, `{"kind":"projects","projectIds":[…]}`
 * or `{"kind":"folder","path":"…"}`. A global server becomes `all`, a project's server
 * `projects` with that project. Names become unique across servers: the unique index is created
 * unless existing rows already share a name, which are then kept and the API refuses new
 * duplicates. A server's key and OAuth secrets move to the global scope, so that adding projects
 * to the scope needs no retyped key (the secret's AAD is its id, so no re-encryption).
 * Portable: PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table mcp_servers add column scope text not null default ${sql.lit(ALL)}`.execute(
    db,
  );
  const { rows } = await sql<Row>`select id, name, project_id from mcp_servers`.execute(db);
  for (const row of rows) {
    if (row.project_id === null) continue;
    const scope = JSON.stringify({ kind: 'projects', projectIds: [row.project_id] });
    await sql`update mcp_servers set scope = ${scope} where id = ${row.id}`.execute(db);
    for (const name of [`mcp.${row.id}`, `mcp-oauth.${row.id}`]) {
      await sql`
        update secrets set project_id = null
        where name = ${name} and project_id is not null
          and not exists (select 1 from secrets g where g.name = ${name} and g.project_id is null)
      `.execute(db);
    }
  }
  await db.schema.dropIndex('mcp_servers_scope_name').execute();
  await db.schema.alterTable('mcp_servers').dropColumn('project_id').execute();
  if (new Set(rows.map((r) => r.name)).size === rows.length) {
    await db.schema
      .createIndex('mcp_servers_name')
      .unique()
      .on('mcp_servers')
      .column('name')
      .execute();
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex('mcp_servers_name').ifExists().execute();
  await db.schema.alterTable('mcp_servers').addColumn('project_id', 'text').execute();
  const { rows } = await sql<{ id: string; scope: string }>`
    select id, scope from mcp_servers
  `.execute(db);
  for (const row of rows) {
    const scope = JSON.parse(row.scope) as { kind: string; projectIds?: string[] };
    const only =
      scope.kind === 'projects' && scope.projectIds?.length === 1 ? scope.projectIds[0] : null;
    if (only)
      await sql`update mcp_servers set project_id = ${only} where id = ${row.id}`.execute(db);
  }
  await db.schema.alterTable('mcp_servers').dropColumn('scope').execute();
  await sql`create unique index mcp_servers_scope_name on mcp_servers (coalesce(project_id, ''), name)`.execute(
    db,
  );
}
