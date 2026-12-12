// The only writer of the transcript index: reads new complete lines of every transcript file into
// SQLite (files, chunks, calls, usage_daily). index-queries.ts reads the same file; embed.py adds
// the embeddings table's vectors. Erasable TypeScript only (the CLI runs from source in development).

import {
  closeSync,
  chmodSync,
  mkdirSync,
  opendirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
} from 'node:fs';
import type { Dirent, BigIntStats } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import Database from 'better-sqlite3';
import {
  FILES_V2_COLUMNS,
  JSON_LIST_COLUMNS,
  META_COLUMNS,
  PARSER_VERSION,
  SCHEMA,
  SCHEMA_VERSION,
  type HistoryPaths,
} from './index-schema.ts';
import {
  Chunker,
  chunkRow,
  classify,
  noteRecord,
  parseRecord,
  wanted,
  type Call,
  type ChunkPiece,
  type FileMeta,
  type Rec,
} from './transcript-parse.ts';
import { fnmatchCase, pyJsonDumps } from './text-compat.ts';

export type Db = Database.Database;

/** The part of fs.Stats the indexer keeps: Python's st_ino, st_size and st_mtime (a float of seconds). */
export interface FileStat {
  ino: number;
  size: number;
  mtime: number;
}

export const statOf = (path: string): FileStat => {
  const st: BigIntStats = statSync(path, { bigint: true });
  const ns = st.mtimeNs;
  return {
    ino: Number(st.ino),
    size: Number(st.size),
    // CPython: sec + nsec * 1e-9
    mtime: Number(ns / 1_000_000_000n) + Number(ns % 1_000_000_000n) * 1e-9,
  };
};

/** A failed system call, as opposed to a bug or a database error. */
export const isSystemError = (e: unknown): boolean =>
  e instanceof Error && typeof (e as NodeJS.ErrnoException).syscall === 'string';

// ---------------------------------------------------------------- database

/** Opens the index for writing, creating the folder, the file and the schema; adds missing columns. */
export const connectWritable = (paths: HistoryPaths): Db => {
  mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });
  chmodSync(paths.dataDir, 0o700);
  const db = new Database(paths.dbPath, { timeout: 60_000 });
  chmodSync(paths.dbPath, 0o600);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.exec(SCHEMA);
  migrate(db);
  return db;
};

/**
 * Adds the schema 2 columns to a schema 1 index. update and embed both connect, so the check is
 * repeated under the write lock.
 */
const migrate = (db: Db): void => {
  const todo = (): (readonly [string, string])[] => {
    const have = new Set(
      db
        .prepare<[], { name: string }>('PRAGMA table_info(files)')
        .all()
        .map((r) => r.name),
    );
    return FILES_V2_COLUMNS.filter(([n]) => !have.has(n));
  };
  if (todo().length === 0) return;
  db.exec('BEGIN IMMEDIATE');
  for (const [name, typ] of todo()) db.exec(`ALTER TABLE files ADD COLUMN ${name} ${typ}`);
  db.exec('COMMIT');
};

export const metaGet = (db: Db, key: string): string | null => {
  const row = db
    .prepare<[string], { value: string }>('SELECT value FROM meta WHERE key=?')
    .get(key);
  return row ? row.value : null;
};

export const metaSet = (db: Db, key: string, value: string | number): void => {
  db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run(key, String(value));
};

export const loadExcludes = (excludeFile: string): string[] => {
  let text: string;
  try {
    text = readFileSync(excludeFile, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  return text
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
};

export const excluded = (project: string, pats: readonly string[]): boolean =>
  pats.some((p) => fnmatchCase(project, p));

const deleteFileRows = (db: Db, fileId: number, keepFile = false): void => {
  for (const table of ['chunks', 'calls', 'usage_daily']) {
    db.prepare(`DELETE FROM ${table} WHERE file_id=?`).run(fileId);
  }
  if (!keepFile) db.prepare('DELETE FROM files WHERE id=?').run(fileId);
};

/** crc32 of the 64 bytes before offset. */
const tailCrc = (fd: number, offset: number): number => {
  if (offset <= 0) return 0;
  const start = Math.max(0, offset - 64);
  const buf = Buffer.alloc(offset - start);
  let got = 0;
  while (got < buf.length) {
    const n = readSync(fd, buf, got, buf.length - got, start + got);
    if (n === 0) break;
    got += n;
  }
  return crc32(buf.subarray(0, got));
};

const agentMeta = (path: string): [string | null, string | null] => {
  try {
    const m: unknown = JSON.parse(readFileSync(`${path.slice(0, -6)}.meta.json`, 'utf8'));
    if (typeof m !== 'object' || m === null || Array.isArray(m)) return [null, null];
    const o = m as Rec;
    return [
      (o['agentType'] as string | undefined) ?? null,
      (o['description'] as string | undefined) ?? null,
    ];
  } catch {
    return [null, null];
  }
};

// ---------------------------------------------------------------- reading a file

const BLOCK = 4 << 20;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** The complete lines (with their newline) of a file from offset; a last line without newline is left out. */
function* completeLines(fd: number, offset: number): Generator<Buffer> {
  const buf = Buffer.allocUnsafe(BLOCK);
  let pos = offset;
  let carry: Buffer = Buffer.alloc(0);
  for (;;) {
    const n = readSync(fd, buf, 0, BLOCK, pos);
    if (n === 0) return;
    pos += n;
    const data = carry.length ? Buffer.concat([carry, buf.subarray(0, n)]) : buf.subarray(0, n);
    let start = 0;
    for (let nl = data.indexOf(0x0a, start); nl >= 0; nl = data.indexOf(0x0a, start)) {
      yield data.subarray(start, nl + 1);
      start = nl + 1;
    }
    carry = Buffer.from(data.subarray(start));
  }
}

interface FilesRow extends Record<string, unknown> {
  id: number;
  inode: number | null;
  size: number;
  mtime: number | null;
  offset: number;
  tail_crc: number | null;
  next_seq: number;
  pending: string | null;
  missing: number;
}

const parseList = (s: unknown): unknown[] =>
  typeof s === 'string' && s ? (JSON.parse(s) as unknown[]) : [];

/** Reads new complete lines of one file into the index. Returns the chunks written, or null when the file is unchanged. */
export const indexFile = (
  db: Db,
  path: string,
  project: string,
  sessionId: string,
  agentId: string | null,
  st: FileStat,
): number | null => {
  const row = db.prepare<[string], FilesRow>('SELECT * FROM files WHERE path=?').get(path);
  if (
    // eslint-disable-next-line @typescript-eslint/prefer-optional-chain -- row stays narrowed below
    row &&
    row.inode === st.ino &&
    row.size === st.size &&
    row.mtime === st.mtime &&
    !row.missing
  ) {
    return null;
  }
  const fd = openSync(path, 'r');
  let offset: number;
  let nextSeq: number;
  let pending: ChunkPiece[];
  let fileId: number;
  let meta: FileMeta;
  const calls = new Map<string, Call>();
  let chunker: Chunker;
  let crc: number;
  try {
    let reset = false;
    if (row) {
      if (row.inode !== st.ino || st.size < row.offset) reset = true;
      else if (tailCrc(fd, row.offset) !== row.tail_crc) reset = true;
    }
    const fresh = (): FileMeta => ({ turns: 0, prs: [], derived_from: [], compactions: [] });
    if (!row) {
      const [atype, adesc] = agentId ? agentMeta(path) : [null, null];
      const cur = db
        .prepare(
          'INSERT INTO files(path, project, session_id, agent_id, agent_type, agent_desc) VALUES (?,?,?,?,?,?)',
        )
        .run(path, project, sessionId, agentId, atype, adesc);
      fileId = Number(cur.lastInsertRowid);
      offset = 0;
      nextSeq = 0;
      pending = [];
      meta = fresh();
    } else {
      fileId = row.id;
      if (reset) {
        deleteFileRows(db, fileId, true);
        offset = 0;
        nextSeq = 0;
        pending = [];
        meta = fresh();
      } else {
        db.prepare('DELETE FROM chunks WHERE file_id=? AND open=1').run(fileId);
        offset = row.offset;
        nextSeq = row.next_seq;
        pending = parseList(row.pending ?? '[]') as ChunkPiece[];
        meta = fresh();
        const m = meta as unknown as Record<string, unknown>;
        for (const k of META_COLUMNS) if (row[k] !== null && row[k] !== undefined) m[k] = row[k];
        for (const k of JSON_LIST_COLUMNS) m[k] = parseList(row[k]);
      }
    }
    chunker = new Chunker(pending);
    const subagent = agentId !== null;
    for (const line of completeLines(fd, offset)) {
      offset += line.length;
      if (!wanted(line)) continue;
      let r: unknown;
      try {
        r = JSON.parse(UTF8.decode(line));
      } catch {
        continue;
      }
      if (typeof r !== 'object' || r === null || Array.isArray(r)) continue;
      noteRecord(r as Rec, meta, calls);
      for (const p of parseRecord(r as Rec, subagent, meta)) chunker.add(...p);
    }
    crc = tailCrc(fd, offset);
  } finally {
    closeSync(fd);
  }
  let written = 0;
  const insert = db.prepare(
    'INSERT INTO chunks(file_id, seq, open, uuid, ts, text, hash) VALUES (?,?,?,?,?,?,?)',
  );
  for (const pieces of chunker.done) {
    const [uuid, ts, text, h] = chunkRow(pieces);
    insert.run(fileId, nextSeq, 0, uuid ?? null, ts ?? null, text, h);
    nextSeq += 1;
    written += 1;
  }
  if (chunker.cur.length) {
    const [uuid, ts, text, h] = chunkRow(chunker.cur);
    insert.run(fileId, nextSeq, 1, uuid ?? null, ts ?? null, text, h);
    written += 1;
  }
  if (calls.size) writeCalls(db, fileId, calls);
  const m = meta as unknown as Record<string, unknown>;
  for (const k of JSON_LIST_COLUMNS) {
    const list = meta[k];
    m[k] = list.length ? pyJsonDumps(list) : null;
  }
  db.prepare(
    'UPDATE files SET size=?, inode=?, mtime=?, offset=?, tail_crc=?, next_seq=?, pending=?, missing=0, ' +
      `${META_COLUMNS.map((k) => `${k}=?`).join(', ')} WHERE id=?`,
  ).run(
    st.size,
    st.ino,
    st.mtime,
    offset,
    crc,
    nextSeq,
    pyJsonDumps(chunker.cur),
    ...META_COLUMNS.map((k) => (m[k] ?? null) as string | number | null),
    fileId,
  );
  return written;
};

/** Upserts the calls read from one file, then rebuilds its usage_daily rows. */
const writeCalls = (db: Db, fileId: number, calls: Map<string, Call>): void => {
  const oldTools = db.prepare<[number, string], { tools: string | null }>(
    'SELECT tools FROM calls WHERE file_id=? AND request_id=?',
  );
  const upsert = db.prepare(
    'INSERT INTO calls(file_id, request_id, ts, model, account_uuid, input, output, cache_read,' +
      ' cache_write_5m, cache_write_1h, web_search, tools) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)' +
      ' ON CONFLICT(file_id, request_id) DO UPDATE SET ts=excluded.ts, model=excluded.model,' +
      ' account_uuid=excluded.account_uuid, input=excluded.input, output=excluded.output,' +
      ' cache_read=excluded.cache_read, cache_write_5m=excluded.cache_write_5m,' +
      ' cache_write_1h=excluded.cache_write_1h, web_search=excluded.web_search, tools=excluded.tools',
  );
  for (const [rid, c] of calls) {
    // A request can straddle two reads of a growing file: add the tool counts already stored for it.
    const old = oldTools.get(fileId, rid);
    const tools = c.tools;
    if (old) {
      const stored = JSON.parse(old.tools ?? '{}') as Record<string, number>;
      for (const [name, k] of Object.entries(stored)) tools.set(name, (tools.get(name) ?? 0) + k);
    }
    upsert.run(
      fileId,
      rid,
      c.ts,
      c.model,
      c.account_uuid,
      c.input,
      c.output,
      c.cache_read,
      c.cache_write_5m,
      c.cache_write_1h,
      c.web_search,
      tools.size ? pyJsonDumps(tools, true) : null,
    );
  }
  rebuildUsageDaily(db, fileId);
};

/**
 * Models priced by prompt size (input + cache read + cache writes of a call): calls over the limit
 * are summed under the model id plus the suffix, which prices.ts has a row for.
 */
const TIERS: readonly (readonly [string, number, string])[] = [
  ['claude-haiku-5-5', 100000, ' (>100k)'],
];

const usageModelExpr = (): string => {
  const whens = TIERS.map(
    ([p, n, suffix]) =>
      ` WHEN model LIKE '${p}%' AND input + cache_read + cache_write_5m + cache_write_1h > ${n} THEN '${suffix}'`,
  ).join('');
  return `coalesce(model, '') || CASE${whens} ELSE '' END`;
};

const rebuildUsageDaily = (db: Db, fileId: number): void => {
  db.prepare('DELETE FROM usage_daily WHERE file_id=?').run(fileId);
  db.prepare(
    "INSERT INTO usage_daily SELECT coalesce(date(ts, 'localtime'), substr(ts, 1, 10)), file_id," +
      ` ${usageModelExpr()}, coalesce(account_uuid, ''), count(*), sum(input), sum(output), sum(cache_read),` +
      ' sum(cache_write_5m), sum(cache_write_1h), min(ts), max(ts)' +
      ' FROM calls WHERE file_id=? GROUP BY 1, 3, 4',
  ).run(fileId);
};

/** One-off: files indexed before TIERS existed get their usage_daily rows split from their calls. */
const splitUsageTiers = (db: Db): void => {
  if (metaGet(db, 'usage_tiers') === '1') return;
  const likes = TIERS.map(([p]) => `model LIKE '${p}%'`).join(' OR ');
  const ids = db
    .prepare<[], { file_id: number }>(`SELECT DISTINCT file_id FROM calls WHERE ${likes}`)
    .all();
  for (const { file_id } of ids) rebuildUsageDaily(db, file_id);
  metaSet(db, 'usage_tiers', 1);
};

// ---------------------------------------------------------------- discovery

const isDir = (dir: string, e: Dirent): boolean => {
  if (e.isSymbolicLink()) {
    try {
      return statSync(join(dir, e.name)).isDirectory();
    } catch {
      return false;
    }
  }
  return e.isDirectory();
};

/**
 * os.walk(top): the files of a folder first, then its subfolders, each in directory order (the
 * order of the first read decides chunk ids, which search ties fall back on); symlinked folders
 * are not entered.
 */
function* walkFiles(dir: string): Generator<string> {
  const entries: Dirent[] = [];
  try {
    const d = opendirSync(dir);
    try {
      for (let e = d.readSync(); e; e = d.readSync()) entries.push(e);
    } finally {
      d.closeSync();
    }
  } catch {
    return;
  }
  const dirs: string[] = [];
  for (const e of entries) {
    if (isDir(dir, e)) {
      if (!e.isSymbolicLink()) dirs.push(join(dir, e.name));
    } else yield join(dir, e.name);
  }
  for (const d of dirs) yield* walkFiles(d);
}

export function* walkTranscripts(
  paths: HistoryPaths,
  pats: readonly string[],
): Generator<[string, [string, string, string | null]]> {
  const projects = readdirSync(paths.projects).sort();
  for (const project of projects) {
    const pdir = join(paths.projects, project);
    let dir: boolean;
    try {
      dir = statSync(pdir).isDirectory();
    } catch {
      dir = false;
    }
    if (!dir || excluded(project, pats)) continue;
    for (const p of walkFiles(pdir)) {
      if (!p.endsWith('.jsonl')) continue;
      const c = classify(p, paths.projects);
      if (c) yield [p, c];
    }
  }
}

// ---------------------------------------------------------------- update

/**
 * Takes the update lock: an exclusive SQLite lock on update.lock, held until the returned function
 * runs or the process ends (the kernel drops it on a crash). embed.py probes the same lock.
 * Returns null when another update holds it.
 */
export const acquireUpdateLock = (dataDir: string): (() => void) | null => {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const lock = new Database(join(dataDir, 'update.lock'), { timeout: 0 });
  try {
    lock.exec('BEGIN EXCLUSIVE');
  } catch (e) {
    lock.close();
    if ((e as { code?: string }).code === 'SQLITE_BUSY') return null;
    throw e;
  }
  return () => {
    lock.close();
  };
};

export interface UpdateIo {
  out: (s: string) => void;
  err: (s: string) => void;
}

const isoNow = (): string => `${new Date().toISOString().slice(0, 19)}+00:00`;

/** `update [--reindex] [-v]`: index new transcript lines. Returns the exit status. */
export const cmdUpdate = (
  paths: HistoryPaths,
  args: { reindex: boolean; verbose: boolean },
  io: UpdateIo,
): number => {
  process.umask(0o077);
  const release = acquireUpdateLock(paths.dataDir);
  if (!release) return 0; // another update is running
  try {
    const t0 = Date.now();
    const db = connectWritable(paths);
    try {
      const pats = loadExcludes(paths.excludeFile);
      db.exec('BEGIN');
      // Projects excluded after they were indexed leave the index now.
      for (const row of db
        .prepare<[], { id: number; project: string }>('SELECT id, project FROM files')
        .all()) {
        if (excluded(row.project, pats)) deleteFileRows(db, row.id);
      }
      const full = args.reindex || metaGet(db, 'parser_version') !== String(PARSER_VERSION);
      // Set from the start of a full re-read until a pass completes, also across an interrupted run:
      // while set, most chunks are missing, and embed.py must not delete their vectors as orphans.
      const rereading = full || metaGet(db, 'reindex_in_progress') !== null;
      if (full) {
        metaSet(db, 'reindex_in_progress', isoNow());
        // Rows of transcripts already gone from disk stay: they cannot be read again, and search
        // keeps covering them.
        const onDisk = 'SELECT id FROM files WHERE missing=0';
        for (const table of ['usage_daily', 'calls', 'chunks']) {
          db.exec(`DELETE FROM ${table} WHERE file_id IN (${onDisk})`);
        }
        db.exec('DELETE FROM files WHERE missing=0');
        metaSet(db, 'parser_version', PARSER_VERSION);
      }
      metaSet(db, 'schema_version', SCHEMA_VERSION);
      splitUsageTiers(db);
      db.exec('COMMIT');
      const seen = new Set<string>();
      let changed = 0;
      let chunks = 0;
      for (const [path, [project, sessionId, agentId]] of walkTranscripts(paths, pats)) {
        seen.add(path);
        db.exec('BEGIN');
        try {
          const n = indexFile(db, path, project, sessionId, agentId, statOf(path));
          db.exec('COMMIT');
          if (n !== null) {
            changed += 1;
            chunks += n;
            if (args.verbose) io.err(`${String(n).padStart(6)} ${path}\n`);
          }
        } catch (e) {
          if (db.inTransaction) db.exec('ROLLBACK');
          if (!isSystemError(e)) throw e;
          if (args.verbose) io.err(`skip ${path}: ${(e as Error).message}\n`);
        }
      }
      const known = db
        .prepare<[], { id: number; path: string }>('SELECT id, path FROM files WHERE missing=0')
        .all();
      const gone = known.filter((r) => !seen.has(r.path)).map((r) => r.id);
      db.exec('BEGIN');
      const mark = db.prepare('UPDATE files SET missing=1 WHERE id=?');
      for (const id of gone) mark.run(id);
      metaSet(db, 'last_update', isoNow());
      db.exec("DELETE FROM meta WHERE key='reindex_in_progress'");
      db.exec('COMMIT');
      if (changed > 2000) db.exec("INSERT INTO chunks_fts(chunks_fts) VALUES ('optimize')");
      if (rereading) db.exec('VACUUM'); // a full re-read leaves the old rows' pages free
      if (args.verbose || changed) {
        io.out(
          `modelboard-history: ${changed} files updated, ${chunks} chunks written, ` +
            `${gone.length} files gone from disk, ${Math.round((Date.now() - t0) / 1000)}s\n`,
        );
      }
    } finally {
      db.close();
    }
    return 0;
  } finally {
    release();
  }
};
