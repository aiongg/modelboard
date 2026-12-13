import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * As SQLite's `search_docs`, without a full-text index: PostgreSQL searches it with ILIKE, which
 * is enough for one person's data. A `tsvector` column can replace it without changing the writers.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table search_docs (
      kind text not null,
      id text not null,
      project_id text not null references projects(id) on delete cascade,
      task_id text,
      title text not null,
      body text not null default '',
      context text not null default '',
      primary key (kind, id)
    )`.execute(db);
  await sql`create index search_docs_project on search_docs (project_id)`.execute(db);
  await sql`
    insert into search_docs (kind, id, project_id, task_id, title, body)
    select 'task', t.id, t.project_id, t.id, t.title,
      coalesce(p.key || '-' || t.number, '') || ' ' || replace(t.state, '_', ' ') || ' ' ||
      coalesce((select string_agg(i.data::jsonb ->> 'text', chr(10))
                from board_items i where i.task_id = t.id and i.kind = 'note'), '')
    from tasks t join projects p on p.id = t.project_id`.execute(db);
  await sql`
    insert into search_docs (kind, id, project_id, task_id, title, body)
    select 'chat', a.id, a.project_id, null, a.title, ''
    from agents a where a.task_id is null`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table search_docs`.execute(db);
}
