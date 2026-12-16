import { ProjectId, TaskId } from '@modelboard/shared';
import type { ItemId, SearchHit } from '@modelboard/shared';
import { PostgresAdapter, sql } from 'kysely';
import type { Kysely } from 'kysely';
import type { SearchRepository } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

/** A document's body is cut here; the cap keeps the index small and rows quick to write. */
const BODY_MAX = 20_000;
/** Data fields that name a card, first one present wins. */
const TITLE_FIELDS = ['title', 'claim', 'caption', 'command', 'url', 'path', 'name'];
/** Data fields that are markup, not prose. */
const SKIPPED_FIELDS = new Set(['html']);

/** Every text in a card's data, depth first, without markup and data URLs. */
export const dataTexts = (value: unknown, key = '', depth = 0): string[] => {
  if (typeof value === 'string') {
    return SKIPPED_FIELDS.has(key) || value.startsWith('data:') || value === '' ? [] : [value];
  }
  if (depth >= 3 || value === null || typeof value !== 'object') return [];
  const entries = Array.isArray(value)
    ? value.map((v): [string, unknown] => [key, v])
    : Object.entries(value);
  return entries.flatMap(([k, v]) => dataTexts(v, k, depth + 1));
};

const cardTitle = (kind: string, data: unknown): string => {
  if (data !== null && typeof data === 'object') {
    for (const field of TITLE_FIELDS) {
      const value = (data as Record<string, unknown>)[field];
      if (typeof value === 'string' && value.trim() !== '') return value.trim().slice(0, 200);
    }
  }
  return kind;
};

const SNIPPET_MAX = 160;

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

/** FTS5 query: every word a prefix, all required; punctuation never reaches the parser. */
export const ftsQuery = (text: string): string | undefined => {
  const words = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.length === 0 ? undefined : words.map((w) => `"${w}"*`).join(' ');
};

/** `%`, `_` and `\` of a LIKE pattern, matched literally. */
const likeEscape = (text: string): string => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The search index. The other repositories call the `reindex*` methods in the statements that
 * write the row they mirror, on the same connection, so the index is written in the same
 * transaction by every writer. Notes are indexed in their task's document; other cards on their
 * own, with the text of the message that posted them (`setCardContext`) kept apart.
 */
export class KyselySearchRepository implements SearchRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async reindexTask(id: string): Promise<void> {
    const task = await this.db
      .selectFrom('tasks')
      .innerJoin('projects', 'projects.id', 'tasks.project_id')
      .leftJoin('projects as numbering', 'numbering.id', 'projects.numbering_project_id')
      .select([
        'tasks.id',
        'tasks.project_id',
        'tasks.title',
        'tasks.state',
        'tasks.number',
        'tasks.path',
        'tasks.aliases',
      ])
      .select((eb) => eb.fn.coalesce('numbering.key', 'projects.key').as('key'))
      .where('tasks.id', '=', id)
      .executeTakeFirst();
    if (!task) return;
    const catchup = await this.db
      .selectFrom('task_catchups')
      .select('text')
      .where('task_id', '=', id)
      .executeTakeFirst();
    const notes = await this.db
      .selectFrom('board_items')
      .select('data')
      .where('task_id', '=', id)
      .where('kind', '=', 'note')
      .orderBy('created_at')
      .execute();
    const noteText = notes.flatMap(({ data }) => {
      const { text } = JSON.parse(data) as { text?: unknown };
      return typeof text === 'string' ? [text] : [];
    });
    const key = task.key === null ? '' : `${task.key}-${task.path ?? String(task.number)} `;
    // Earlier keys, such as those of tasks merged into this one, find it too.
    const aliases = (JSON.parse(task.aliases) as unknown[]).filter(
      (a): a is string => typeof a === 'string',
    );
    const keys = `${key}${aliases.map((a) => `${a} `).join('')}`;
    // Notes first, so a snippet starts with prose, not the key.
    const body = `${[...noteText, catchup?.text ?? ''].join('\n')}\n${keys}${task.state.replaceAll('_', ' ')}`;
    await this.#upsert('task', id, task.project_id, id, task.title, clip(body, BODY_MAX));
  }

  /** A card on a task. A note has no document of its own: its task's text holds it. */
  async reindexItem(id: string): Promise<void> {
    const row = await this.db
      .selectFrom('board_items')
      .innerJoin('tasks', 'tasks.id', 'board_items.task_id')
      .select(['board_items.id', 'board_items.kind', 'board_items.data', 'tasks.project_id'])
      .select('board_items.task_id')
      .where('board_items.id', '=', id)
      .executeTakeFirst();
    if (!row) {
      await this.removeItem(id);
      return;
    }
    if (row.kind === 'note') {
      await this.removeItem(id);
      return;
    }
    const data = JSON.parse(row.data) as unknown;
    await this.#upsert(
      'card',
      id,
      row.project_id,
      row.task_id,
      cardTitle(row.kind, data),
      clip(dataTexts(data).join('\n'), BODY_MAX),
    );
  }

  /** The cards of task `from` moved to task `to`. */
  async moveCards(from: string, to: string): Promise<void> {
    await this.db
      .updateTable('search_docs')
      .set({ task_id: to })
      .where('kind', '=', 'card')
      .where('task_id', '=', from)
      .execute();
  }

  async removeItem(id: string): Promise<void> {
    await this.db
      .deleteFrom('search_docs')
      .where('kind', '=', 'card')
      .where('id', '=', id)
      .execute();
  }

  /** Chats only: an agent that is a task's session is found through its task. */
  async reindexAgent(id: string): Promise<void> {
    const agent = await this.db
      .selectFrom('agents')
      .select(['id', 'project_id', 'task_id', 'title'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (agent?.task_id !== null) {
      await this.db
        .deleteFrom('search_docs')
        .where('kind', '=', 'chat')
        .where('id', '=', id)
        .execute();
      return;
    }
    await this.#upsert('chat', id, agent.project_id, null, agent.title, '');
  }

  /**
   * Hook for the assistant text around the message that posted the card (the session's
   * transcript entry before the tool call that created it). Transcripts are not in the database,
   * so nothing calls this yet.
   */
  async setCardContext(itemId: ItemId, text: string): Promise<void> {
    await this.db
      .updateTable('search_docs')
      .set({ context: clip(text, BODY_MAX) })
      .where('kind', '=', 'card')
      .where('id', '=', itemId)
      .execute();
  }

  async #upsert(
    kind: string,
    id: string,
    projectId: string,
    taskId: string | null,
    title: string,
    body: string,
  ): Promise<void> {
    await this.db
      .insertInto('search_docs')
      .values({ kind, id, project_id: projectId, task_id: taskId, title, body })
      .onConflict((oc) =>
        oc
          .columns(['kind', 'id'])
          .doUpdateSet({ project_id: projectId, task_id: taskId, title, body }),
      )
      .execute();
  }

  async search(
    query: string,
    projectId: ProjectId | undefined,
    limit: number,
  ): Promise<SearchHit[]> {
    const postgres = this.db.getExecutor().adapter instanceof PostgresAdapter;
    const rows = postgres
      ? await this.#searchLike(query, projectId, limit)
      : await this.#searchFts(query, projectId, limit);
    return rows.map((row) => ({
      kind: row.kind as SearchHit['kind'],
      id: row.id,
      ...(row.task_id !== null && { taskId: TaskId.parse(row.task_id) }),
      projectId: ProjectId.parse(row.project_id),
      title: row.title,
      snippet: row.snippet.replace(/\s+/g, ' ').trim(),
    }));
  }

  async #searchFts(query: string, projectId: ProjectId | undefined, limit: number) {
    const match = ftsQuery(query);
    if (match === undefined) return [];
    const project = projectId === undefined ? sql`` : sql`and d.project_id = ${projectId}`;
    // Column weights: a title match outranks a body match, which outranks the surrounding text.
    // The snippet is of the body, or of the context when only that matches.
    const { rows } = await sql<SearchRow>`
      select d.kind, d.id, d.project_id, d.task_id, d.title,
        coalesce(nullif(snippet(search_fts, 1, '', '', '…', 16), ''),
                 snippet(search_fts, 2, '', '', '…', 16)) as snippet
      from search_fts join search_docs d on d.rowid = search_fts.rowid
      where search_fts match ${match} ${project}
      order by bm25(search_fts, 10.0, 1.0, 2.0), d.kind, d.id
      limit ${limit}`.execute(this.db);
    return rows.map((row) => ({ ...row, snippet: clip(row.snippet, SNIPPET_MAX) }));
  }

  /** PostgreSQL: every word must occur somewhere in the document; title matches first. */
  async #searchLike(query: string, projectId: ProjectId | undefined, limit: number) {
    const words = query.match(/[\p{L}\p{N}]+/gu) ?? [];
    if (words.length === 0) return [];
    const patterns = words.map((w) => `%${likeEscape(w)}%`);
    const text = sql`(d.title || ' ' || d.body || ' ' || d.context)`;
    const every = sql.join(
      patterns.map((p) => sql`${text} ilike ${p} escape '\\'`),
      sql` and `,
    );
    const inTitle = sql.join(
      patterns.map((p) => sql`d.title ilike ${p} escape '\\'`),
      sql` and `,
    );
    const project = projectId === undefined ? sql`` : sql`and d.project_id = ${projectId}`;
    const { rows } = await sql<SearchRow>`
      select d.kind, d.id, d.project_id, d.task_id, d.title,
        substr(d.body, 1, ${SNIPPET_MAX}) as snippet
      from search_docs d
      where ${every} ${project}
      order by case when ${inTitle} then 0 else 1 end, d.kind, d.id
      limit ${limit}`.execute(this.db);
    return rows;
  }
}

interface SearchRow {
  kind: string;
  id: string;
  project_id: string;
  task_id: string | null;
  title: string;
  snippet: string;
}
