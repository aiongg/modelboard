import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/** `SUBTASK_NUMBER_BASE` when this migration was written. */
const SUBTASK_NUMBER_BASE = 1_000_000;
/** The search repository's cap on a document's body when this migration was written. */
const BODY_MAX = 20_000;

interface Row {
  id: string;
  project_id: string;
  number: number;
  parent_id: string | null;
  aliases: string;
  state: string;
}

/**
 * Sub-task keys: a task's key is `<project key>-<path>`, where a top-level task's path is its
 * number and a sub-task's is its parent's path, a dot, and its number among the parent's
 * sub-tasks (`MD-40.3`). Existing sub-tasks are numbered per parent in creation order; their
 * earlier key becomes an alias, and their `number` stays, so workers on earlier releases, which
 * show `<project key>-<number>`, show that alias. New sub-tasks take their `number` from
 * `projects.next_subtask_number`, above every top-level number. Each task counts its sub-tasks
 * in `next_child_number`, so a number is never reused under one parent. Portable: PostgreSQL
 * runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('tasks').addColumn('path', 'text').execute();
  await db.schema
    .alterTable('tasks')
    .addColumn('next_child_number', 'integer', (c) => c.notNull().defaultTo(1))
    .execute();
  await db.schema
    .alterTable('projects')
    .addColumn('next_subtask_number', 'integer', (c) =>
      c.notNull().defaultTo(SUBTASK_NUMBER_BASE),
    )
    .execute();

  const { rows: projects } = await sql<{ id: string; key: string | null }>`
    select id, key from projects
  `.execute(db);
  const keys = new Map(projects.map((p) => [p.id, p.key ?? '']));
  const { rows } = await sql<Row>`
    select id, project_id, number, parent_id, aliases, state from tasks
    order by created_at, id
  `.execute(db);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const children = new Map<string, Row[]>();
  const roots: Row[] = [];
  for (const row of rows) {
    const parent = row.parent_id === null ? undefined : byId.get(row.parent_id);
    if (parent) children.set(parent.id, [...(children.get(parent.id) ?? []), row]);
    else roots.push(row);
  }

  const paths = new Map<string, string>();
  const queue = roots.map((r) => ({ row: r, path: String(r.number) }));
  for (let item = queue.shift(); item; item = queue.shift()) {
    paths.set(item.row.id, item.path);
    (children.get(item.row.id) ?? []).forEach((child, i) => {
      queue.push({ row: child, path: `${item.path}.${String(i + 1)}` });
    });
  }

  const renumbered: string[] = [];
  for (const row of rows) {
    // A task in a parent loop, which the use cases never write, keeps its number as its path.
    const path = paths.get(row.id) ?? String(row.number);
    const next = (children.get(row.id)?.length ?? 0) + 1;
    const oldKey = `${keys.get(row.project_id) ?? ''}-${String(row.number)}`;
    const aliases = JSON.parse(row.aliases) as unknown[];
    const moved = path !== String(row.number);
    if (moved && !aliases.includes(oldKey)) aliases.push(oldKey);
    if (moved) renumbered.push(row.id);
    await sql`
      update tasks
      set path = ${path}, next_child_number = ${next}, aliases = ${JSON.stringify(aliases)}
      where id = ${row.id}
    `.execute(db);
    row.aliases = JSON.stringify(aliases);
  }

  // The search document of a renumbered task, as the search repository writes it.
  for (const id of renumbered) {
    const row = byId.get(id);
    if (!row) continue;
    const { rows: notes } = await sql<{ data: string }>`
      select data from board_items where task_id = ${id} and kind = 'note' order by created_at
    `.execute(db);
    const noteText = notes.flatMap(({ data }) => {
      const { text } = JSON.parse(data) as { text?: unknown };
      return typeof text === 'string' ? [text] : [];
    });
    const aliases = (JSON.parse(row.aliases) as unknown[]).filter(
      (a): a is string => typeof a === 'string',
    );
    const key = `${keys.get(row.project_id) ?? ''}-${paths.get(id) ?? ''} `;
    const body = `${noteText.join('\n')}\n${key}${aliases.map((a) => `${a} `).join('')}${row.state.replaceAll('_', ' ')}`;
    const clipped = body.length <= BODY_MAX ? body : `${body.slice(0, BODY_MAX - 1)}…`;
    await sql`
      update search_docs set body = ${clipped} where kind = 'task' and id = ${id}
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('projects').dropColumn('next_subtask_number').execute();
  await db.schema.alterTable('tasks').dropColumn('next_child_number').execute();
  await db.schema.alterTable('tasks').dropColumn('path').execute();
}
