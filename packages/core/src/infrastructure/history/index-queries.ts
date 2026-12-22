/* eslint-disable @typescript-eslint/no-non-null-assertion, @typescript-eslint/prefer-nullish-coalescing -- the port keeps Python's `or` (empty strings fall through) and indexes regex groups and arrays it has just checked */
// Queries on the transcript index, run in a worker thread (index-worker.ts) because a common
// search word takes a few hundred milliseconds. index-writer.ts owns the schema and is its only
// writer; this opens it read-only. Node runs this file and index-worker.ts without a build in
// development, so both stay erasable TypeScript: no parameter properties, no enums, type-only
// imports from the domain. The `modelboard-history` command (history-cli.ts) searches through
// the same code.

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
import { SCHEMA_VERSION } from './index-schema.ts';
import { WORD, collapseSpace, cpLen, cpSlice, pySplit, pyStrip } from './text-compat.ts';
import {
  usageHours,
  usageReport,
  type SessionFacts,
  type UsageHourRow,
  type UsageReportRow,
} from './usage-report.ts';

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

/** The working directory and account of each session's main conversation, as `m` beside `f`. */
const MAIN_CONVERSATIONS =
  ' LEFT JOIN (SELECT session_id, max(cwd) AS cwd, max(account_uuid) AS acct FROM files' +
  ' WHERE agent_id IS NULL GROUP BY session_id) m ON m.session_id = f.session_id';

/** Usage reports kept at once: a few ranges per project and account filter. */
const USAGE_MEMO_MAX = 16;
export const CONVERSATION_ID = /^[0-9a-f][0-9a-f-]{34}[0-9a-f]$/;
export const AGENT_ID = /^a[0-9a-f]{6,40}$/;
// A session-manager name like host:session says less than the AI title.
export const MANAGER_TITLE = new RegExp(`^[${WORD}.-]+:[${WORD}./-]+$`, 'u');

const FTS_SYNTAX = new RegExp(`["*^]|(?<![${WORD}])(?:AND|OR|NOT|NEAR)(?![${WORD}])`, 'u');
const HAS_WORD = new RegExp(`[${WORD}]`, 'u');

/** FTS5 syntax passes through; else each term is quoted and joined by op. */
export const ftsQuery = (q: string, op: 'AND' | 'OR' = 'AND'): string => {
  if (FTS_SYNTAX.test(q)) return q;
  return pySplit(q)
    .filter((t) => HAS_WORD.test(t))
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
  SELECT r.chunk_id, r.seq, r.ts, r.score, f.* FROM ranked r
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

/** Filters with their dates resolved: `since` is an inclusive lower bound on c.ts, `until` an exclusive upper bound. */
export interface ResolvedFilters {
  /** Substring of the project directory name or the working directory. */
  project?: string | null;
  cwds: readonly string[] | null;
  accountUuids: readonly string[] | null;
  since: string | null;
  until: string | null;
  mainOnly: boolean;
}

/**
 * A WHERE fragment over chunks c and files f, each part led by ' AND ', and its parameters.
 * cwds: exact working directories (an empty list matches nothing). accountUuids: sessions any of
 * them ran, by a session-owner record or a call (an empty list matches nothing).
 */
export const whereOf = (f: ResolvedFilters): { where: string; params: unknown[] } => {
  const parts: string[] = [];
  const params: unknown[] = [];
  if (f.project) {
    parts.push('(f.project LIKE ? OR f.cwd LIKE ?)');
    params.push(`%${f.project}%`, `%${f.project}%`);
  }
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
    params.push(f.until);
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

/** whereOf for the domain's filters: `until` is a date, inclusive. */
export const filterSql = (f: IndexFilters): { where: string; params: unknown[] } =>
  whereOf({ ...f, until: f.until ? nextDay(f.until) : null });

export interface FileRow {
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

/** A files row as search results need it, with the chunk it was found by. */
export interface HitRow extends FileRow {
  path: string;
  project: string;
  chunk_id: number;
  seq: number;
  ts: string | null;
  score: number;
}

type TitleFields = Pick<
  FileRow,
  'agent_id' | 'agent_type' | 'agent_desc' | 'custom_title' | 'ai_title' | 'first_prompt'
>;

/** A conversation's title: a subagent's task, else the AI title, a custom name, or the first prompt. */
export const titleOf = (r: TitleFields): string => {
  if (r.agent_id) {
    return pyStrip(`subagent ${r.agent_type || '?'}: ${r.agent_desc || r.first_prompt || ''}`);
  }
  const custom = r.custom_title && !MANAGER_TITLE.test(r.custom_title) ? r.custom_title : null;

  return r.ai_title || custom || cpSlice(r.first_prompt ?? '', 0, 80);
};

const LABEL = /(?:^|\n\n)(Owner|Claude|Brief|Agent)( \(continued\))?: /g;

type Message = IndexChunks['chunks'][number]['messages'][number];

/**
 * Splits a chunk's text into messages at the role labels the chunk renderer writes at the start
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

/** A search hit in the domain's shape. */
const indexHit = (r: HitRow, score: number, snippet: string): IndexHits['hits'][number] => ({
  ref: `${r.agent_id ?? r.session_id}:${r.seq}`,
  sessionId: r.session_id,
  agentId: r.agent_id,
  agentType: r.agent_type,
  seq: r.seq,
  ts: r.ts,
  score,
  snippet,
});

/** `SESSION[:CHUNK]` or `AGENT_ID[:CHUNK]`, as hits print them, to the files row and chunk number. */
export const resolveRef = (
  db: Database.Database,
  ref: string,
): { file: FileRow & { path: string; project: string }; seq: number | null } => {
  const m = /^([0-9A-Za-z-]+?)(?::([0-9]+))?$/.exec(pyStrip(ref));
  if (!m)
    throw new IndexQueryError(
      'invalid',
      `bad ref '${ref}': use SESSION[:CHUNK] or AGENT_ID[:CHUNK]`,
    );
  const key = m[1]!;
  if (key.length < 6) {
    throw new IndexQueryError('invalid', 'give at least 6 characters of the session or agent id');
  }
  type Row = FileRow & { path: string; project: string };
  let rows = db
    .prepare<[string], Row>('SELECT * FROM files WHERE agent_id IS NULL AND session_id LIKE ?')
    .all(`${key}%`);
  if (rows.length === 0) {
    rows = db.prepare<[string], Row>('SELECT * FROM files WHERE agent_id LIKE ?').all(`${key}%`);
  }
  if (rows.length === 0) {
    throw new IndexQueryError('not_found', `no indexed session or subagent matches '${key}'`);
  }
  if (rows.length > 1) {
    const ids = rows
      .slice(0, 5)
      .map((r) => r.agent_id || r.session_id)
      .join(', ');
    throw new IndexQueryError('invalid', `'${key}' matches several: ${ids}`);
  }
  return { file: rows[0]!, seq: m[2] === undefined ? null : Number(m[2]) };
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

  /**
   * Chunks with all the query's terms by bm25, best first and at most perSession per session;
   * when none has them all, chunks with any. The rows carry the whole files row of each hit.
   */
  searchRows(
    q: string,
    where: string,
    params: readonly unknown[],
    { limit, perSession }: { limit: number; perSession: number },
  ): { rows: HitRow[]; snippets: Map<number, string>; note: string | null } {
    const db = this.#open();
    const sql = HITS_SQL(where);
    let fq = ftsQuery(q, 'AND');
    if (!fq) return { rows: [], snippets: new Map(), note: null };
    try {
      let rows = db.prepare<unknown[], HitRow>(sql).all(fq, ...params, perSession, limit);
      let note: string | null = null;
      const anyFq = ftsQuery(q, 'OR');
      if (rows.length === 0 && anyFq !== fq) {
        fq = anyFq;
        rows = db.prepare<unknown[], HitRow>(sql).all(fq, ...params, perSession, limit);
        note = 'no chunk has all the terms; showing chunks with any of them';
      }
      return {
        rows,
        snippets: this.#snippets(
          fq,
          rows.map((r) => r.chunk_id),
        ),
        note,
      };
    } catch (err) {
      const message = (err as Error).message;
      if (BAD_QUERY.test(message)) throw new IndexQueryError('invalid', `bad query: ${message}`);
      throw err;
    }
  }

  /** The marked snippet of each chunk for the FTS query fq; chunks that do not match have none. */
  #snippets(fq: string, ids: readonly number[]): Map<number, string> {
    return new Map(
      this.#open()
        .prepare<[string, string], { id: number; s: string }>(SNIPPETS_SQL)
        .all(fq, JSON.stringify(ids))
        .map((x) => [x.id, x.s]),
    );
  }

  keywordSearch(
    q: string,
    filters: IndexFilters,
    options: { limit: number; perSession: number },
  ): IndexHits {
    const { where, params } = filterSql(filters);
    const { rows, snippets, note } = this.searchRows(q, where, params, options);
    const hits = rows.map((r) =>
      indexHit(
        r,
        Math.round(-r.score * 1000) / 1000,
        collapseSpace(snippets.get(r.chunk_id) ?? ''),
      ),
    );
    return { hits, note };
  }

  /** Chunk ids by bm25: chunks with all the terms first, then chunks with any. */
  ftsCandidates(q: string, filters: IndexFilters, n: number): number[] {
    const { where, params } = filterSql(filters);
    return this.ftsCandidatesWhere(q, where, params, n);
  }

  ftsCandidatesWhere(q: string, where: string, params: readonly unknown[], n: number): number[] {
    const db = this.#open();
    const sql =
      'SELECT c.id FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid' +
      ` JOIN files f ON f.id = c.file_id WHERE chunks_fts MATCH ?${where}` +
      ' ORDER BY bm25(chunks_fts) LIMIT ?';
    const out: number[] = [];
    const seen = new Set<number>();
    for (const fq of new Set([ftsQuery(q, 'AND'), ftsQuery(q, 'OR')])) {
      if (!fq || out.length >= n) break;
      let rows: { id: number }[];
      try {
        rows = db.prepare<unknown[], { id: number }>(sql).all(fq, ...params, n);
      } catch (err) {
        const message = (err as Error).message;
        if (BAD_QUERY.test(message)) throw new IndexQueryError('invalid', `bad query: ${message}`);
        throw err;
      }
      for (const { id } of rows) {
        if (!seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
    }
    return out.slice(0, n);
  }

  /**
   * Hits for [chunk id, score] pairs, best first, at most perSession per session. The snippet
   * marks the query's words (any of them); a chunk that does not contain them shows its first
   * 300 characters.
   */
  rankedRows(
    q: string,
    ranked: readonly (readonly [number, number])[],
    limit: number,
    perSession: number,
  ): { row: HitRow; score: number; snippet: string }[] {
    const db = this.#open();
    const ids = ranked.map(([id]) => id);
    const rows = new Map<number, HitRow & { text: string }>();
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      const found = db
        .prepare<unknown[], HitRow & { text: string }>(
          'SELECT c.id AS chunk_id, c.seq, c.ts, c.text, f.* FROM chunks c' +
            ` JOIN files f ON f.id = c.file_id WHERE c.id IN (${marks(part.length)})`,
        )
        .all(...part);
      for (const r of found) rows.set(r.chunk_id, r);
    }
    const taken = new Map<string, number>();
    const chosen: { row: HitRow & { text: string }; score: number }[] = [];
    for (const [cid, score] of ranked) {
      const r = rows.get(cid);
      if (!r || (taken.get(r.session_id) ?? 0) >= perSession) continue;
      taken.set(r.session_id, (taken.get(r.session_id) ?? 0) + 1);
      chosen.push({ row: r, score });
      if (chosen.length >= limit) break;
    }
    const fq = ftsQuery(q, 'OR');
    let snippets = new Map<number, string>();
    if (fq && chosen.length) {
      try {
        snippets = this.#snippets(
          fq,
          chosen.map((c) => c.row.chunk_id),
        );
      } catch {
        // a query FTS5 cannot parse: every hit shows the start of its text
      }
    }
    return chosen.map(({ row, score }) => ({
      row,
      score: Math.round(score * 1e4) / 1e4,
      snippet:
        snippets.get(row.chunk_id) ??
        cpSlice(row.text, 0, 300) + (cpLen(row.text) > 300 ? '…' : ''),
    }));
  }

  rankedHits(
    q: string,
    ranked: readonly (readonly [number, number])[],
    limit: number,
    perSession: number,
  ): IndexHits {
    return {
      hits: this.rankedRows(q, ranked, limit, perSession).map((h) =>
        indexHit(h.row, h.score, collapseSpace(h.snippet)),
      ),
      note: null,
    };
  }

  /** The session or subagent a ref names, and the id of its chunk when the ref has a chunk number. */
  chunkOfRef(ref: string): { sessionId: string; chunkId: number | null } {
    const db = this.#open();
    const { file, seq } = resolveRef(db, ref);
    const c =
      seq === null
        ? undefined
        : db
            .prepare<[number, number], { id: number }>(
              'SELECT id FROM chunks WHERE file_id = ? AND seq = ?',
            )
            .get(file.id, seq);
    return { sessionId: file.session_id, chunkId: c ? c.id : null };
  }

  /** A read-only connection, for the command-line reports. */
  database(): Database.Database {
    return this.#open();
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
   * range reads usage_daily through its primary key (day first). Only the hours read `calls`,
   * which holds a row per API request: a few days of it through calls_ts, never the whole table.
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

  #usageReport(filters: IndexUsageFilters): IndexUsageReport {
    const { cwds, accountUuids, since, until } = filters;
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
          MAIN_CONVERSATIONS +
          (where.length > 0 ? ` WHERE ${where.join(' AND ')}` : '') +
          ' GROUP BY 1, 2, 3, 4, 5, 6, 7',
      )
      .all(...params);
    return {
      ...usageReport(rows, (ids) => this.#sessionFacts(ids)),
      hours: usageHours(this.#usageHourRows(filters)),
    };
  }

  /** The calls around the range's last day, summed per UTC hour and model. */
  #usageHourRows({ cwds, accountUuids, until }: IndexUsageFilters): UsageHourRow[] {
    const db = this.#open();
    const last =
      until ?? db.prepare<[], { ts: string | null }>('SELECT max(ts) AS ts FROM calls').get()?.ts;
    if (!last) return [];
    // A date sorts before every timestamp of its day, so these bound whole UTC days.
    const day = (delta: number) =>
      new Date(Date.parse(last.slice(0, 10)) + delta * 86_400_000).toISOString().slice(0, 10);
    const where = ['c.ts >= ?', 'c.ts < ?'];
    const params: unknown[] = [day(-3), day(2)];
    if (cwds) {
      where.push('m.cwd IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(cwds));
    }
    if (accountUuids) {
      where.push(
        "COALESCE(NULLIF(c.account_uuid, ''), m.acct, '') IN (SELECT value FROM json_each(?))",
      );
      params.push(JSON.stringify(accountUuids));
    }
    // CROSS JOIN keeps calls outermost, so only the days asked for are read.
    return db
      .prepare<unknown[], UsageHourRow>(
        'SELECT substr(c.ts, 1, 13) AS hour, c.model AS model, sum(c.input) AS input,' +
          ' sum(c.output) AS output, sum(c.cache_read) AS cache_read,' +
          ' sum(c.cache_write_5m + c.cache_write_1h) AS cache_write' +
          ' FROM calls c INDEXED BY calls_ts' +
          (cwds || accountUuids
            ? ' CROSS JOIN files f ON f.id = c.file_id' + MAIN_CONVERSATIONS
            : '') +
          ` WHERE ${where.join(' AND ')} GROUP BY 1, 2 ORDER BY 1`,
      )
      .all(...params);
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
