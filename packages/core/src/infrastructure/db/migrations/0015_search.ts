import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * Search over tasks, cards and chats. `search_docs` holds one row per searchable thing, written by
 * the repositories in the transaction that writes the thing; `search_fts` is an FTS5 index over it,
 * kept in step by triggers. Notes are indexed as part of their task, not as cards.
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
    create virtual table search_fts using fts5(
      title, body, context,
      content='search_docs', content_rowid='rowid',
      tokenize='unicode61 remove_diacritics 2', prefix='2 3'
    )`.execute(db);
  await sql`
    create trigger search_docs_ai after insert on search_docs begin
      insert into search_fts(rowid, title, body, context)
      values (new.rowid, new.title, new.body, new.context);
    end`.execute(db);
  await sql`
    create trigger search_docs_ad after delete on search_docs begin
      insert into search_fts(search_fts, rowid, title, body, context)
      values ('delete', old.rowid, old.title, old.body, old.context);
    end`.execute(db);
  await sql`
    create trigger search_docs_au after update on search_docs begin
      insert into search_fts(search_fts, rowid, title, body, context)
      values ('delete', old.rowid, old.title, old.body, old.context);
      insert into search_fts(rowid, title, body, context)
      values (new.rowid, new.title, new.body, new.context);
    end`.execute(db);

  // Existing rows. Cards' bodies are their top-level text fields; later writes index every field.
  await sql`
    insert into search_docs (kind, id, project_id, task_id, title, body)
    select 'task', t.id, t.project_id, t.id, t.title,
      coalesce(p.key || '-' || t.number, '') || ' ' || replace(t.state, '_', ' ') || ' ' ||
      coalesce((select group_concat(json_extract(i.data, '$.text'), char(10))
                from board_items i where i.task_id = t.id and i.kind = 'note'), '')
    from tasks t join projects p on p.id = t.project_id`.execute(db);
  await sql`
    insert into search_docs (kind, id, project_id, task_id, title, body)
    select 'chat', a.id, a.project_id, null, a.title, ''
    from agents a where a.task_id is null`.execute(db);
  await sql`
    insert into search_docs (kind, id, project_id, task_id, title, body)
    select 'card', i.id, t.project_id, i.task_id,
      coalesce(json_extract(i.data, '$.title'), json_extract(i.data, '$.claim'),
               json_extract(i.data, '$.caption'), json_extract(i.data, '$.command'),
               json_extract(i.data, '$.url'), json_extract(i.data, '$.path'), i.kind),
      coalesce((select group_concat(j.value, char(10)) from json_each(i.data) j
                where j.type = 'text' and j.key <> 'html'), '')
    from board_items i join tasks t on t.id = i.task_id
    where i.kind not in ('note', 'agent')`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table search_fts`.execute(db);
  await sql`drop table search_docs`.execute(db);
}
