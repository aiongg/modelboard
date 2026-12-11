// Queries on the transcript index, run in a worker thread (index-worker.ts) because a common
// search word takes a few hundred milliseconds. index.py owns the schema and is its only
// writer; this opens it read-only. Node runs this file and index-worker.ts without a build in
// development, so both stay erasable TypeScript: no parameter properties, no enums, type-only
// imports from the domain.
//
// Keyword search is index.py's fts_query, filter_sql and fts_search; keep them in step.

import { existsSync } from 'node:fs';
import Database from 'better-sqlite3';
import type {
  IndexChunks,
  IndexConversation,
  IndexConversationRef,
  IndexCwd,
  IndexFilters,
  IndexHits,
  IndexLink,
  IndexSummary,
  IndexUsage,
  IndexUsageFilters,
  IndexUsageReport,
} from '../../domain/transcript-index.ts';
import { usageReport, type SessionFacts, type UsageReportRow } from './usage-report.ts';

export type IndexErrorKind = 'unavailable' | 'invalid' | 'not_found';

/** An error the adapter turns into the matching domain error. */
export class IndexQueryError extends Error {
  readonly kind: IndexErrorKind;
  constructor(kind: IndexErrorKind, message: string) {
    super(message);
    this.kind = kind;
    this.name = 'IndexQueryError';
  }
}

const SCHEMA_VERSION = 2;
/** Usage reports kept at once: a few ranges per project and account filter. */
const USAGE_MEMO_MAX = 16;
export const CONVERSATION_ID = /^[0-9a-f][0-9a-f-]{34}[0-9a-f]$/;
export const AGENT_ID = /^a[0-9a-f]{6,40}$/;
// index.py's MUXBOARD_TITLE: a session-manager name like host:session says less than the AI title.
const MANAGER_TITLE = /^[\w.-]+:[\w./-]+$/;

const WORD = '\\p{L}\\p{N}_';
const FTS_SYNTAX = new RegExp(`["*^]|(?<![${WORD}])(?:AND|OR|NOT|NEAR)(?![${WORD}])`, 'u');
const HAS_WORD = new RegExp(`[${WORD}]`, 'u');

/** index.py's fts_query: FTS5 syntax passes through; else each term is quoted and joined by op. */
export const ftsQuery = (q: string, op: 'AND' | 'OR' = 'AND'): string => {
  if (FTS_SYNTAX.test(q)) return q;
  return q
    .split(/\s+/)
    .filter((t) => t !== '' && HAS_WORD.test(t))
    .map((t) => `"${t.replaceAll('"', '""')}"`)
    .join(` ${op} `);
};

const HITS_SQL = (where: string): string => `
  WITH hits AS (
    SELECT c.id AS chunk_id, c.seq, c.ts, f.id AS fid, f.session_id, bm25(chunks_fts) AS score
    FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid JOIN files f ON f.id = c.file_id
    WHERE chunks_fts MATCH ?${where}),
  ranked AS (
    SELECT *, row_number() OVER (PARTITION BY session_id ORDER BY score) AS rn FROM hits)
  SELECT r.chunk_id, r.seq, r.ts, r.score, f.session_id, f.agent_id, f.agent_type FROM ranked r
  JOIN files f ON f.id = r.fid WHERE r.rn <= ? ORDER BY r.score LIMIT ?`;

// Snippets of the hit chunks in one statement. `+rowid` keeps the id list away from FTS5: given a
// rowid constraint it evaluates the whole match again for each id, which for a prefix query such as
// `t*` costs about 100 ms per hit. (A JS number bound to `rowid = ?` would also need a CAST:
// better-sqlite3 binds it as a REAL, and FTS5 then ignores the constraint.)
const SNIPPETS_SQL =
  "SELECT rowid AS id, snippet(chunks_fts, 0, '«', '»', '…', 40) AS s FROM chunks_fts" +
  ' WHERE chunks_fts MATCH ? AND +rowid IN (SELECT value FROM json_each(?))';

const BAD_QUERY = /fts5|syntax|unterminated|unknown special query|no such column|malformed MATCH/i;

const marks = (n: number): string => Array<string>(n).fill('?').join(',');

/** The day after a YYYY-MM-DD date. */
const nextDay = (day: string): string =>
  new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10);

/**
 * index.py's filter_sql: a WHERE fragment over chunks c and files f, each part led by ' AND ',
 * and its parameters.
 */
export const filterSql = (f: IndexFilters): { where: string; params: unknown[] } => {
  const parts: string[] = [];
  const params: unknown[] = [];
  if (f.cwds) {
    parts.push(`f.cwd IN (${marks(f.cwds.length)})`);
    params.push(...f.cwds);
  }
  if (f.since) {
    parts.push('c.ts >= ?');
    params.push(f.since);
  }
  if (f.until) {
    parts.push('c.ts < ?');
    params.push(nextDay(f.until));
  }
  if (f.mainOnly) parts.push('f.agent_id IS NULL');
  if (f.accountUuids) {
    const m = marks(f.accountUuids.length);
    parts.push(
      `f.session_id IN (SELECT session_id FROM files WHERE account_uuid IN (${m})` +
        ` OR id IN (SELECT file_id FROM usage_daily WHERE account_uuid IN (${m})))`,
    );
    params.push(...f.accountUuids, ...f.accountUuids);
  }
  return { where: parts.map((p) => ` AND ${p}`).join(''), params };
};

interface FileRow {
  id: number;
  session_id: string;
  agent_id: string | null;
  agent_type: string | null;
  agent_desc: string | null;
  cwd: string | null;
  custom_title: string | null;
  ai_title: string | null;
  first_prompt: string | null;
  first_ts: string | null;
  last_ts: string | null;
  account_uuid: string | null;
  git_branch: string | null;
  prs: string | null;
  derived_from: string | null;
  compactions: string | null;
  turns: number | null;
  model: string | null;
  missing: number;
}

type TitleFields = Pick<
  FileRow,
  'agent_id' | 'agent_type' | 'agent_desc' | 'custom_title' | 'ai_title' | 'first_prompt'
>;

/** index.py's display_title. */
export const titleOf = (r: TitleFields): string => {
  if (r.agent_id) {
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty string falls through, as with Python's `or`
    return `subagent ${r.agent_type || '?'}: ${r.agent_desc || r.first_prompt || ''}`.trim();
  }
  const custom = r.custom_title && !MANAGER_TITLE.test(r.custom_title) ? r.custom_title : null;
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty string falls through, as with Python's `or`
  return r.ai_title || custom || (r.first_prompt ?? '').slice(0, 80);
};

const LABEL = /(?:^|\n\n)(Owner|Claude|Brief|Agent)( \(continued\))?: /g;

type Message = IndexChunks['chunks'][number]['messages'][number];

/**
 * Splits a chunk's text into messages at the role labels index.py's render() writes at the start
 * of a chunk and after a blank line. Consecutive pieces of one role carry no label, so they come
 * back as one message.
 */
export const splitMessages = (text: string): Message[] => {
  const out: Message[] = [];
  let last: Message | null = null;
  let at = 0;
  LABEL.lastIndex = 0;
  for (let m = LABEL.exec(text); m; m = LABEL.exec(text)) {
    if (last) last.text = text.slice(at, m.index);
    else if (m.index > 0) out.push({ role: null, cont: true, text: text.slice(0, m.index) });
    last = {
      role: (m[1] ?? '').toLowerCase() as Message['role'],
      cont: m[2] !== undefined,
      text: '',
    };
    out.push(last);
    at = m.index + m[0].length;
  }
  if (last) last.text = text.slice(at);
  else out.push({ role: null, cont: true, text });
  return out;
};

const ms = (ts: string | null | undefined): number | null => (ts ? Date.parse(ts) || null : null);

const parseList = (s: string | null): unknown[] => {
  try {
    const v: unknown = JSON.parse(s ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

const parseObj = (s: string | null): Record<string, unknown> => {
  try {
    const v: unknown = JSON.parse(s ?? '{}');
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

interface UsageRow {
  file_id: number;
  acct: string;
  model: string;
  calls: number;
  input: number;
  output: number;
  cache_read: number;
  cache_write_5m: number;
  cache_write_1h: number;
}

type UsageSums = Partial<
  Record<'calls' | 'input' | 'output' | 'cache_read' | 'cache_write_5m' | 'cache_write_1h', number>
>;

interface TaggedUsage extends UsageRow {
  sid: string;
  /** A subagent made these calls. */
  sub: boolean;
}

/** Tokens of a usage row: everything the model read or wrote, cache included. */
const tokensOf = (u: UsageSums): number =>
  (u.input ?? 0) +
  (u.output ?? 0) +
  (u.cache_read ?? 0) +
  (u.cache_write_5m ?? 0) +
  (u.cache_write_1h ?? 0);

const USAGE_KEYS = [
  'calls',
  'input',
  'output',
  'cache_read',
  'cache_write_5m',
  'cache_write_1h',
] as const;

const addUsage = (into: UsageSums, u: UsageSums): UsageSums => {
  for (const k of USAGE_KEYS) into[k] = (into[k] ?? 0) + (u[k] ?? 0);
  return into;
};

const usageView = (u: UsageSums): IndexUsage => ({
  calls: u.calls ?? 0,
  input: u.input ?? 0,
  output: u.output ?? 0,
  cacheRead: u.cache_read ?? 0,
  cacheWrite5m: u.cache_write_5m ?? 0,
  cacheWrite1h: u.cache_write_1h ?? 0,
  tokens: tokensOf(u),
});

const groupBy = <T, K>(items: readonly T[], key: (item: T) => K): Map<K, T[]> => {
  const out = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
};

const CONV_COLUMNS =
  'id, session_id, agent_id, agent_type, agent_desc, cwd, custom_title, ai_title, first_prompt,' +
  ' first_ts, last_ts, account_uuid, git_branch, prs, derived_from, compactions, turns, model, missing';

const prsOf = (r: FileRow): IndexSummary['prs'] =>
  parseList(r.prs).flatMap((p) =>
    isRecord(p) && typeof p['n'] === 'number' && typeof p['url'] === 'string'
      ? [{ n: p['n'], url: p['url'], repo: str(p['repo']) }]
      : [],
  );

/** A conversation as a list shows it. */
const summarize = (r: FileRow, usage: readonly TaggedUsage[]): IndexSummary => {
  const all: UsageSums = {};
  const sub: UsageSums = {};
  const uuids = new Set<string>(r.account_uuid ? [r.account_uuid] : []);
  for (const u of usage) {
    addUsage(all, u);
    if (u.sub) addUsage(sub, u);
    else if (u.acct) uuids.add(u.acct);
  }
  const start = ms(r.first_ts);
  const end = ms(r.last_ts);
  return {
    id: r.session_id,
    title: titleOf(r),
    cwd: r.cwd,
    firstTs: r.first_ts,
    lastTs: r.last_ts,
    durationMs: start && end ? end - start : 0,
    turns: r.turns ?? 0,
    accountUuids: [...uuids],
    model: r.model,
    branch: r.git_branch,
    prs: prsOf(r),
    tokens: tokensOf(all),
    subagentTokens: tokensOf(sub),
    usage: usageView(all),
    missing: !!r.missing,
  };
};

/** The read-only index and the queries on it. Opens on first use. */
export class IndexQueries {
  readonly #path: string;
  #db: Database.Database | null = null;
  readonly #memo = new Map<string, { v: unknown; value: unknown }>();
  readonly #usageMemo = new Map<string, { v: unknown; value: IndexUsageReport }>();

  constructor(path: string) {
    this.#path = path;
  }

  #open(): Database.Database {
    if (this.#db) return this.#db;
    if (!existsSync(this.#path)) {
      throw new IndexQueryError(
        'unavailable',
        'no history index yet: run `modelboard-history update`',
      );
    }
    let db: Database.Database;
    try {
      db = new Database(this.#path, { readonly: true, fileMustExist: true, timeout: 2000 });
    } catch (err) {
      throw new IndexQueryError(
        'unavailable',
        `the history index can't be opened: ${(err as Error).message}`,
      );
    }
    let version = 0;
    try {
      const row = db
        .prepare<[], { value: string }>("SELECT value FROM meta WHERE key='schema_version'")
        .get();
      version = Number(row?.value ?? 0);
    } catch {
      // no meta table: an index from before versions were recorded
    }
    if (version < SCHEMA_VERSION) {
      db.close();
      throw new IndexQueryError(
        'unavailable',
        'the history index is from an older version: run `modelboard-history update`',
      );
    }
    this.#db = db;
    return db;
  }

  close(): void {
    this.#db?.close();
    this.#db = null;
  }

  /** A value computed from the whole index, kept until another connection commits. */
  #cached<T>(key: string, fn: () => T): T {
    const v = this.#open().pragma('data_version', { simple: true });
    const hit = this.#memo.get(key);
    if (hit && hit.v === v) return hit.value as T;
    const value = fn();
    this.#memo.set(key, { v, value });
    return value;
  }

  indexedAt(): string | null {
    const row = this.#open()
      .prepare<[], { value: string }>("SELECT value FROM meta WHERE key='last_update'")
      .get();
    return row?.value ?? null;
  }

  hasEmbeddings(): boolean {
    try {
      return !!this.#open().prepare('SELECT 1 FROM embeddings LIMIT 1').get();
    } catch (err) {
      if (err instanceof IndexQueryError) throw err;
      return false;
    }
  }

  keywordSearch(
    q: string,
    filters: IndexFilters,
    { limit, perSession }: { limit: number; perSession: number },
  ): IndexHits {
    const db = this.#open();
    const { where, params } = filterSql(filters);
    const sql = HITS_SQL(where);
    let fq = ftsQuery(q, 'AND');
    if (!fq) return { hits: [], note: null };
    interface HitRow {
      chunk_id: number;
      seq: number;
      ts: string | null;
      score: number;
      session_id: string;
      agent_id: string | null;
      agent_type: string | null;
    }
    try {
      let rows = db.prepare<unknown[], HitRow>(sql).all(fq, ...params, perSession, limit);
      let note: string | null = null;
      const anyFq = ftsQuery(q, 'OR');
      if (rows.length === 0 && anyFq !== fq) {
        fq = anyFq;
        rows = db.prepare<unknown[], HitRow>(sql).all(fq, ...params, perSession, limit);
        note = 'no chunk has all the terms; showing chunks with any of them';
      }
      const snippets = new Map(
        db
          .prepare<[string, string], { id: number; s: string }>(SNIPPETS_SQL)
          .all(fq, JSON.stringify(rows.map((r) => r.chunk_id)))
          .map((x) => [x.id, x.s]),
      );
      const hits = rows.map((r) => ({
        ref: `${r.agent_id ?? r.session_id}:${r.seq}`,
        sessionId: r.session_id,
        agentId: r.agent_id,
        agentType: r.agent_type,
        seq: r.seq,
        ts: r.ts,
        score: Math.round(-r.score * 1000) / 1000,
        snippet: (snippets.get(r.chunk_id) ?? '').split(/\s+/).filter(Boolean).join(' '),
      }));
      return { hits, note };
    } catch (err) {
      const message = (err as Error).message;
      if (BAD_QUERY.test(message)) throw new IndexQueryError('invalid', `bad query: ${message}`);
      throw err;
    }
  }

  conversationRefs(sessionIds: readonly string[]): IndexConversationRef[] {
    if (sessionIds.length === 0) return [];
    const rows = this.#open()
      .prepare<[string], FileRow>(
        'SELECT session_id, agent_id, agent_type, agent_desc, cwd, custom_title, ai_title,' +
          ' first_prompt, first_ts, last_ts, account_uuid FROM files' +
          ' WHERE session_id IN (SELECT value FROM json_each(?))' +
          ' ORDER BY agent_id IS NOT NULL, last_ts DESC',
      )
      .all(JSON.stringify(sessionIds));
    const out = new Map<string, IndexConversationRef>();
    for (const r of rows) {
      if (out.has(r.session_id)) continue;
      out.set(r.session_id, {
        sessionId: r.session_id,
        title: titleOf(r),
        cwd: r.cwd,
        accountUuid: r.account_uuid,
        firstTs: r.first_ts,
      });
    }
    return [...out.values()];
  }

  mainCwds(): IndexCwd[] {
    return this.#cached('cwds', () =>
      this.#open()
        .prepare<[], { cwd: string; last: string | null; n: number }>(
          'SELECT cwd, max(last_ts) AS last, count(*) AS n FROM files' +
            ' WHERE agent_id IS NULL AND cwd IS NOT NULL AND first_ts IS NOT NULL GROUP BY cwd',
        )
        .all()
        .map((r) => ({ cwd: r.cwd, lastTs: r.last, conversations: r.n })),
    );
  }

  /**
   * File id → its usage per account and model. usage_daily has no index on file_id, but one
   * scan against a list of ids is a few milliseconds.
   */
  #usageByFile(fileIds: readonly number[]): Map<number, UsageRow[]> {
    if (fileIds.length === 0) return new Map();
    const rows = this.#open()
      .prepare<[string], UsageRow>(
        'SELECT file_id, account_uuid AS acct, model, sum(calls) AS calls, sum(input) AS input,' +
          ' sum(output) AS output, sum(cache_read) AS cache_read,' +
          ' sum(cache_write_5m) AS cache_write_5m, sum(cache_write_1h) AS cache_write_1h' +
          ' FROM usage_daily WHERE file_id IN (SELECT value FROM json_each(?)) GROUP BY 1, 2, 3',
      )
      .all(JSON.stringify(fileIds));
    return groupBy(rows, (u) => u.file_id);
  }

  /** Usage of the sessions' main and subagent files, tagged with session and subagent. */
  #usageRows(sessionIds: readonly string[]): TaggedUsage[] {
    if (sessionIds.length === 0) return [];
    const files = this.#open()
      .prepare<[string], { id: number; session_id: string; agent_id: string | null }>(
        'SELECT id, session_id, agent_id FROM files' +
          ' WHERE session_id IN (SELECT value FROM json_each(?))',
      )
      .all(JSON.stringify(sessionIds));
    const byFile = this.#usageByFile(files.map((f) => f.id));
    return files.flatMap((f) =>
      (byFile.get(f.id) ?? []).map((u) => ({
        ...u,
        sid: f.session_id,
        sub: f.agent_id != null,
      })),
    );
  }

  conversations({
    cwds,
    accountUuids,
    before,
    limit,
  }: {
    cwds: readonly string[] | null;
    accountUuids: readonly string[] | null;
    before: string | null;
    limit: number;
  }): { conversations: IndexSummary[]; next: string | null } {
    const db = this.#open();
    const where = ['agent_id IS NULL', 'first_ts IS NOT NULL'];
    const params: unknown[] = [];
    if (cwds) {
      where.push(`cwd IN (${marks(cwds.length)})`);
      params.push(...cwds);
    }
    if (accountUuids) {
      const m = marks(accountUuids.length);
      where.push(
        `(account_uuid IN (${m}) OR id IN (SELECT file_id FROM usage_daily WHERE account_uuid IN (${m})))`,
      );
      params.push(...accountUuids, ...accountUuids);
    }
    if (before) {
      where.push('last_ts < ?');
      params.push(before);
    }
    const rows =
      cwds?.length === 0 || accountUuids?.length === 0
        ? []
        : db
            .prepare<unknown[], FileRow>(
              `SELECT ${CONV_COLUMNS} FROM files WHERE ${where.join(' AND ')}` +
                ' ORDER BY last_ts DESC LIMIT ?',
            )
            .all(...params, limit + 1);
    const page = rows.slice(0, limit);
    const usage = groupBy(this.#usageRows(page.map((r) => r.session_id)), (u) => u.sid);
    return {
      conversations: page.map((r) => summarize(r, usage.get(r.session_id) ?? [])),
      next: rows.length > limit ? (page.at(-1)?.last_ts ?? null) : null,
    };
  }

  #mainFile(sessionId: string): FileRow | undefined {
    return this.#open()
      .prepare<[string], FileRow>(
        `SELECT ${CONV_COLUMNS} FROM files WHERE session_id = ? AND agent_id IS NULL` +
          ' ORDER BY last_ts DESC LIMIT 1',
      )
      .get(sessionId);
  }

  /** The newest main file of a session, or the subagent file of an agent id. */
  #fileOf(id: string): FileRow {
    let row: FileRow | undefined;
    if (CONVERSATION_ID.test(id)) row = this.#mainFile(id);
    else if (AGENT_ID.test(id)) {
      row = this.#open()
        .prepare<[string], FileRow>(`SELECT ${CONV_COLUMNS} FROM files WHERE agent_id = ? LIMIT 1`)
        .get(id);
    } else throw new IndexQueryError('invalid', 'invalid conversation id');
    if (!row) throw new IndexQueryError('not_found', id);
    return row;
  }

  #chunkCount(fileId: number): number {
    return (
      this.#open()
        .prepare<[number], { n: number }>('SELECT count(*) AS n FROM chunks WHERE file_id = ?')
        .get(fileId)?.n ?? 0
    );
  }

  conversation(id: string): IndexConversation {
    const db = this.#open();
    const r = this.#fileOf(id);
    const sid = r.session_id;
    const usage: TaggedUsage[] = r.agent_id
      ? (this.#usageByFile([r.id]).get(r.id) ?? []).map((u) => ({ ...u, sid, sub: false }))
      : this.#usageRows([sid]);
    const summary = summarize(r, usage);
    let accountUuids = summary.accountUuids;
    if (r.agent_id && accountUuids.length === 0) {
      // Subagent files carry no session-owner record: the parent's account ran them.
      const parent = this.#mainFile(sid);
      if (parent?.account_uuid) accountUuids = [parent.account_uuid];
    }

    const byModel: Record<string, UsageSums> = {};
    for (const u of usage) if (!u.sub) addUsage((byModel[u.model || ''] ??= {}), u);

    const compactions = parseList(r.compactions).flatMap((c) =>
      isRecord(c)
        ? [
            {
              ts: str(c['ts']),
              preTokens: typeof c['pre_tokens'] === 'number' ? c['pre_tokens'] : null,
            },
          ]
        : [],
    );

    // Context per call: input plus cache tokens, the size of what the model read.
    const context = db
      .prepare<[number], { ts: string; ctx: number }>(
        'SELECT ts, input + cache_read + cache_write_5m + cache_write_1h AS ctx' +
          ' FROM calls WHERE file_id = ? ORDER BY ts',
      )
      .all(r.id)
      .flatMap((c): [number, number][] => {
        const t = ms(c.ts);
        return t === null ? [] : [[t, c.ctx]];
      });

    // Chains: derived-from records name the earlier conversation; the later ones are found by
    // the same records pointing here.
    const linkTo = (cid: string, via: string | null): IndexLink => {
      const f = CONVERSATION_ID.test(cid) ? this.#mainFile(cid) : undefined;
      return {
        id: cid,
        via,
        title: f ? titleOf(f) : null,
        start: f?.first_ts ?? null,
        indexed: !!f,
      };
    };
    const earlier = parseList(r.derived_from).flatMap((d) =>
      isRecord(d) && typeof d['id'] === 'string' ? [linkTo(d['id'], str(d['via']))] : [],
    );
    const later = r.agent_id
      ? []
      : db
          .prepare<[string], FileRow>(
            `SELECT ${CONV_COLUMNS} FROM files WHERE agent_id IS NULL` +
              ' AND derived_from LIKE ? ORDER BY first_ts',
          )
          .all(`%"${sid}"%`)
          .flatMap((f) =>
            parseList(f.derived_from)
              .filter((d) => isRecord(d) && d['id'] === sid)
              .map((d) => ({
                id: f.session_id,
                via: isRecord(d) ? str(d['via']) : null,
                title: titleOf(f),
                start: f.first_ts,
                indexed: true,
              })),
          );

    let subagents: IndexConversation['subagents'] = [];
    if (!r.agent_id) {
      const subs = db
        .prepare<[string], FileRow>(
          'SELECT id, agent_id, agent_type, agent_desc, first_prompt, first_ts, last_ts, model' +
            ' FROM files WHERE session_id = ? AND agent_id IS NOT NULL ORDER BY first_ts',
        )
        .all(sid);
      const byFile = this.#usageByFile(subs.map((s) => s.id));
      subagents = subs.map((s) => ({
        id: s.agent_id ?? '',
        type: s.agent_type,
        // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty string falls through, as with Python's `or`
        description: s.agent_desc || s.first_prompt || '',
        model: s.model,
        start: s.first_ts,
        end: s.last_ts,
        tokens: (byFile.get(s.id) ?? []).reduce((n, u) => n + tokensOf(u), 0),
      }));
    }

    return {
      ...summary,
      id: r.agent_id ?? summary.id,
      accountUuids,
      parent: r.agent_id ? sid : null,
      agentType: r.agent_id ? r.agent_type : null,
      byModel: Object.fromEntries(Object.entries(byModel).map(([k, v]) => [k, usageView(v)])),
      compactions,
      chunks: this.#chunkCount(r.id),
      context,
      earlier,
      later,
      subagents,
    };
  }

  /**
   * Chunks from seq `from`, split into messages, each with the tool calls made between its
   * first message and the next chunk's.
   */
  chunks(id: string, from: number, n: number): IndexChunks {
    const db = this.#open();
    const r = this.#fileOf(id);
    const total = this.#chunkCount(r.id);
    const rows = db
      .prepare<
        [number, number, number],
        { seq: number; ts: string | null; text: string; open: number }
      >(
        'SELECT seq, ts, text, open FROM chunks WHERE file_id = ? AND seq >= ? ORDER BY seq LIMIT ?',
      )
      .all(r.id, from, n + 1);
    const page = rows.slice(0, n);
    const lo = page.find((c) => c.ts)?.ts;
    const hi = rows.length > n ? (rows[n]?.ts ?? null) : null;
    const calls = lo
      ? db
          .prepare<unknown[], { ts: string; tools: string }>(
            'SELECT ts, tools FROM calls WHERE file_id = ? AND tools IS NOT NULL AND ts >= ?' +
              (hi ? ' AND ts < ?' : '') +
              ' ORDER BY ts',
          )
          .all(r.id, lo, ...(hi ? [hi] : []))
      : [];
    return {
      id,
      total,
      from,
      next: rows.length > n ? (rows[n]?.seq ?? null) : null,
      chunks: page.map((c, i) => {
        const start = c.ts;
        const end = rows[i + 1]?.ts ?? null;
        const tools: Record<string, number> = {};
        if (start) {
          for (const call of calls) {
            if (call.ts < start || (end && call.ts >= end)) continue;
            for (const [k, v] of Object.entries(parseObj(call.tools))) {
              const count = Number(v);
              tools[k] = (tools[k] ?? 0) + (Number.isNaN(count) ? 0 : count);
            }
          }
        }
        return { seq: c.seq, ts: c.ts, open: !!c.open, messages: splitMessages(c.text), tools };
      }),
    };
  }

  /**
   * Usage of the calls the filters match, memoized per filters until the index changes. The day
   * range reads usage_daily through its primary key (day first); never `calls`, which holds a
   * row per API request.
   */
  usage(filters: IndexUsageFilters): IndexUsageReport {
    const v = this.#open().pragma('data_version', { simple: true });
    const key = JSON.stringify(filters);
    const hit = this.#usageMemo.get(key);
    if (hit && hit.v === v) return hit.value;
    const value = this.#usageReport(filters);
    if (this.#usageMemo.size >= USAGE_MEMO_MAX) this.#usageMemo.clear();
    this.#usageMemo.set(key, { v, value });
    return value;
  }

  #usageReport({ cwds, accountUuids, since, until }: IndexUsageFilters): IndexUsageReport {
    const db = this.#open();
    const acct = "COALESCE(NULLIF(u.account_uuid, ''), m.acct, '')";
    const where: string[] = [];
    const params: unknown[] = [];
    if (since !== null) {
      where.push('u.day >= ?');
      params.push(since);
    }
    if (until !== null) {
      where.push('u.day <= ?');
      params.push(until);
    }
    if (cwds) {
      where.push('m.cwd IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(cwds));
    }
    if (accountUuids) {
      where.push(`${acct} IN (SELECT value FROM json_each(?))`);
      params.push(JSON.stringify(accountUuids));
    }
    const rows = db
      .prepare<unknown[], UsageReportRow>(
        `SELECT u.day AS day, u.model AS model, ${acct} AS acct, m.cwd AS cwd,` +
          ' f.session_id AS sid, f.agent_id IS NOT NULL AS sub,' +
          " COALESCE(f.agent_type, '') AS atype, sum(u.calls) AS calls, sum(u.input) AS input," +
          ' sum(u.output) AS output, sum(u.cache_read) AS cache_read,' +
          ' sum(u.cache_write_5m) AS cache_write_5m, sum(u.cache_write_1h) AS cache_write_1h' +
          ' FROM usage_daily u JOIN files f ON f.id = u.file_id' +
          ' LEFT JOIN (SELECT session_id, max(cwd) AS cwd, max(account_uuid) AS acct FROM files' +
          ' WHERE agent_id IS NULL GROUP BY session_id) m ON m.session_id = f.session_id' +
          (where.length > 0 ? ` WHERE ${where.join(' AND ')}` : '') +
          ' GROUP BY 1, 2, 3, 4, 5, 6, 7',
      )
      .all(...params);
    return usageReport(rows, (ids) => this.#sessionFacts(ids));
  }

  /** Title, turns and span of each session's main conversation (its newest main file). */
  #sessionFacts(ids: readonly string[]): Map<string, SessionFacts> {
    const out = new Map<string, SessionFacts>();
    const valid = ids.filter((i) => CONVERSATION_ID.test(i));
    if (valid.length === 0) return out;
    const rows = this.#open()
      .prepare<[string], FileRow>(
        'SELECT session_id, agent_id, agent_type, agent_desc, custom_title, ai_title,' +
          ' first_prompt, first_ts, last_ts, turns FROM files WHERE agent_id IS NULL' +
          ' AND session_id IN (SELECT value FROM json_each(?)) ORDER BY last_ts',
      )
      .all(JSON.stringify(valid));
    for (const r of rows) {
      out.set(r.session_id, {
        title: titleOf(r),
        turns: r.turns ?? 0,
        firstTs: r.first_ts,
        lastTs: r.last_ts,
      });
    }
    return out;
  }
}
