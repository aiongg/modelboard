/* eslint-disable @typescript-eslint/no-non-null-assertion, @typescript-eslint/prefer-nullish-coalescing -- the port keeps Python's `or` (empty strings fall through) and indexes regex groups and arrays it has just checked */
// `modelboard-history update|stats|search|embed|bench`: the command-line side of the transcript index. bin/
// modelboard-history runs it (from the server bundle in a release, from source in development).
// Erasable TypeScript only.

import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import Database from 'better-sqlite3';
import { CANDIDATES, rrf } from './rank-fusion.ts';
import { cmdUpdate, type UpdateIo } from './index-writer.ts';
import {
  EMBED_DIM,
  EMBED_MODEL,
  historyPaths,
  expandUser,
  type HistoryPaths,
} from './index-schema.ts';
import {
  IndexQueries,
  IndexQueryError,
  resolveRef,
  titleOf,
  whereOf,
  type HitRow,
  type ResolvedFilters,
} from './index-queries.ts';
import { collapseSpace, cpSlice } from './text-compat.ts';
import { ensureHistoryVenvSync, historyVenvDir, HistoryVenvError } from './history-venv.ts';

/** An error that ends the command with a message and a status. */
class CliExit extends Error {
  readonly status: number;
  constructor(message: string, status = 1) {
    super(message);
    this.status = status;
  }
}

class VecUnavailable extends Error {}

export interface CliIo extends UpdateIo {
  env: NodeJS.ProcessEnv;
}

const none = (v: string | number | null): string => (v === null ? 'None' : String(v));

// ---------------------------------------------------------------- names and dates

/**
 * Prefixes shortProject strips: the colon-separated folders in $MODELBOARD_HISTORY_ROOTS, outermost
 * first, so a project in a nested root keeps the nested folder's name.
 */
const projectRoots = (env: NodeJS.ProcessEnv, home: string): string[] => {
  const roots = (env['MODELBOARD_HISTORY_ROOTS'] ?? '').split(':').filter((r) => r);
  const paths = new Set(roots.map((r) => posix.normalize(expandUser(r)).replace(/(.)\/+$/, '$1')));
  return [...paths]
    .filter((p) => p !== home)
    .map((p) => `${p}/`)
    .sort((a, b) => a.length - b.length);
};

/** A cwd without its worktree suffix, relative to a configured root or shown under ~; the encoded directory name when the cwd is unknown. */
export const shortProject = (
  cwd: string | null,
  project: string,
  env: NodeJS.ProcessEnv,
  home: string,
): string => {
  if (!cwd) return project;
  const s = cwd.replace(/\/\.claude\/worktrees\/.*/, '');
  for (const pre of [...projectRoots(env, home), `${home}/`]) {
    if (s.startsWith(pre)) {
      const rest = s.slice(pre.length);
      return (pre === `${home}/` ? `~/${rest}` : rest) || s;
    }
  }
  return s;
};

const isoDay = (d: Date): string => d.toISOString().slice(0, 10);

/** YYYY-MM-DD, or a span back from now (30d, 2w, 3m) as a UTC timestamp; `end` makes a date the start of the next day. */
export const parseDate = (s: string, end = false, now = new Date()): string => {
  const m = /^([0-9]+)([dwm])$/.exec(s);
  if (m) {
    const days = Number(m[1]) * ({ d: 1, w: 7, m: 30 } as Record<string, number>)[m[2]!]!;
    return new Date(now.getTime() - days * 864e5).toISOString().slice(0, 19);
  }
  const iso = /^([0-9]{4})-?([0-9]{2})-?([0-9]{2})$/.exec(s);
  const d = iso ? new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))) : null;
  if (!iso || !d || isoDay(d) !== `${iso[1]}-${iso[2]}-${iso[3]}`) {
    throw new CliExit(`bad date '${s}': use YYYY-MM-DD or a span like 30d, 2w, 3m`);
  }
  return isoDay(end ? new Date(d.getTime() + 864e5) : d);
};

// ---------------------------------------------------------------- search

interface CliHit {
  ref: string;
  date: string;
  ts: string | null;
  project: string;
  title: string;
  session_id: string;
  agent_id: string | null;
  agent_type: string | null;
  score: number;
  snippet: string;
  path: string;
}

const makeHit = (
  r: HitRow,
  score: number,
  snippet: string,
  env: NodeJS.ProcessEnv,
  home: string,
): CliHit => ({
  ref: `${r.agent_id || r.session_id}:${r.seq}`,
  date: (r.ts ?? '').slice(0, 10),
  ts: r.ts,
  project: shortProject(r.cwd, r.project, env, home),
  title: titleOf(r),
  session_id: r.session_id,
  agent_id: r.agent_id,
  agent_type: r.agent_type,
  score,
  snippet: collapseSpace(snippet),
  path: r.path,
});

/** embed.py's python, built first if needed; says so on stderr while it builds. */
const embedPython = (script: string, io: CliIo, output: 'inherit' | 'pipe'): string =>
  ensureHistoryVenvSync({
    script,
    env: io.env,
    output,
    onBuild: (dir) => {
      io.err(
        `modelboard-history: building the embedding venv in ${dir} (a first build downloads about 1 GB)\n`,
      );
    },
  });

/** [chunk id, cosine] of the k chunks nearest the query, from embed.py. */
const vectorRank = (
  script: string,
  io: CliIo,
  query: string,
  where: string,
  params: readonly unknown[],
  k: number,
): [number, number][] => {
  const env = io.env;
  let python: string;
  try {
    python = embedPython(script, io, 'pipe');
  } catch (e) {
    if (e instanceof HistoryVenvError) throw new VecUnavailable(e.message);
    throw e;
  }
  const r = spawnSync(python, [script, 'rank'], {
    input: JSON.stringify({ query, where, params, k }),
    encoding: 'utf8',
    timeout: 300_000,
    maxBuffer: 1 << 28,
    env: { HF_HUB_OFFLINE: '1', ...env },
  });
  if (r.error) {
    throw new VecUnavailable(
      (r.error as NodeJS.ErrnoException).code === 'ENOENT'
        ? `${python} not found; remove ${historyVenvDir(env)} to rebuild it`
        : r.error.message,
    );
  }
  if (r.status) {
    const lines = r.stderr.split('\n').filter((x) => x.trim());
    throw new VecUnavailable(
      lines.length ? lines[lines.length - 1]! : `embed.py exited ${r.status}`,
    );
  }
  return (JSON.parse(r.stdout) as { hits: [number, number][] }).hits;
};

const embedScript = (env: NodeJS.ProcessEnv): string => {
  const given = env['MODELBOARD_HISTORY_EMBED_SCRIPT'];
  if (given) return given;
  for (const rel of ['../../../../../history/embed.py', '../../../history/embed.py']) {
    const p = fileURLToPath(new URL(rel, import.meta.url));
    if (existsSync(p)) return p;
  }
  return fileURLToPath(new URL('../../../../../history/embed.py', import.meta.url));
};

interface SearchOptions {
  project: string | undefined;
  since: string | undefined;
  until: string | undefined;
  mainOnly: boolean;
  limit: number;
  mode: 'hybrid' | 'fts' | 'vec';
}

const hasEmbeddings = (db: Database.Database): boolean => {
  try {
    return !!db
      .prepare('SELECT 1 FROM embeddings WHERE model=? AND dim=? LIMIT 1')
      .get(EMBED_MODEL, EMBED_DIM);
  } catch {
    return false;
  }
};

const searchHits = (
  q: IndexQueries,
  query: string,
  o: SearchOptions,
  io: CliIo,
  home: string,
): { hits: CliHit[]; note: string | null } => {
  const filters: ResolvedFilters = {
    project: o.project ?? null,
    cwds: null,
    accountUuids: null,
    since: o.since ? parseDate(o.since) : null,
    until: o.until ? parseDate(o.until, true) : null,
    mainOnly: o.mainOnly,
  };
  const { where, params } = whereOf(filters);
  const perSession = 3;
  if (o.mode === 'fts') {
    const { rows, snippets, note } = q.searchRows(query, where, params, {
      limit: o.limit,
      perSession,
    });
    return {
      hits: rows.map((r) =>
        makeHit(
          r,
          Math.round(-r.score * 1000) / 1000,
          snippets.get(r.chunk_id) ?? '',
          io.env,
          home,
        ),
      ),
      note,
    };
  }
  const vec = vectorRank(embedScript(io.env), io, query, where, params, CANDIDATES);
  const ranked =
    o.mode === 'vec'
      ? vec
      : rrf(
          q.ftsCandidatesWhere(query, where, params, CANDIDATES),
          vec.map(([id]) => id),
        );
  return {
    hits: q
      .rankedRows(query, ranked, o.limit, perSession)
      .map((h) => makeHit(h.row, h.score, h.snippet, io.env, home)),
    note: null,
  };
};

const printHits = (hits: readonly CliHit[], note: string | null, io: CliIo): void => {
  if (note) io.out(`(${note})\n`);
  if (!hits.length) {
    io.out('no matches\n');
    return;
  }
  hits.forEach((h, i) => {
    const sub = h.agent_id ? `  [subagent of ${h.session_id.slice(0, 8)}]` : '';
    io.out(`${String(i + 1).padStart(2)}. ${h.date}  ${h.project}  ${cpSlice(h.title, 0, 90)}\n`);
    io.out(`    ref ${h.ref}${sub}\n`);
    io.out(`    ${cpSlice(h.snippet, 0, 260)}\n`);
  });
};

// ---------------------------------------------------------------- show and stats

const openIndex = (paths: HistoryPaths): Database.Database => {
  if (!existsSync(paths.dbPath)) {
    throw new CliExit(`no index at ${paths.dbPath}; run \`modelboard-history update\` first`);
  }
  return new Database(paths.dbPath, { fileMustExist: true, timeout: 30_000 });
};

const cmdShow = (paths: HistoryPaths, ref: string, context: number, io: CliIo): number => {
  const db = openIndex(paths);
  try {
    const { file: f, seq } = resolveRef(db, ref);
    const full = f;
    const total = (
      db.prepare('SELECT count(*) AS n FROM chunks WHERE file_id=?').get(f.id) as { n: number }
    ).n;
    const n = context;
    const [lo, hi] = seq === null ? [0, 2 * n] : [Math.max(0, seq - n), seq + n];
    const chunks = db
      .prepare(
        'SELECT seq, ts, text FROM chunks WHERE file_id=? AND seq BETWEEN ? AND ? ORDER BY seq',
      )
      .all(f.id, lo, hi) as { seq: number; ts: string | null; text: string }[];
    io.out(`# ${titleOf(f)}\n`);
    io.out(
      `project  ${shortProject(f.cwd, full.project, io.env, paths.home)}${f.cwd ? `  (cwd ${f.cwd})` : ''}\n`,
    );
    if (f.agent_id) io.out(`subagent ${f.agent_id} of session ${f.session_id}\n`);
    else io.out(`session  ${f.session_id}\n`);
    io.out(`file     ${full.path}${f.missing ? '  (deleted from disk)' : ''}\n`);
    io.out(`resume   ${f.cwd ? `cd ${f.cwd} && ` : ''}claude --resume ${f.session_id}\n`);
    io.out(`chunks   ${lo}-${Math.min(hi, total - 1)} of ${total}\n`);
    for (const c of chunks) {
      const mark = c.seq === seq ? '  <<< hit' : '';
      io.out(`\n--- chunk ${c.seq} · ${(c.ts ?? '').slice(0, 16).replace('T', ' ')}${mark}\n`);
      io.out(`${c.text}\n`);
    }
    return 0;
  } catch (e) {
    if (e instanceof IndexQueryError) throw new CliExit(e.message);
    throw e;
  } finally {
    db.close();
  }
};

const cmdStats = (paths: HistoryPaths, io: CliIo): number => {
  const db = openIndex(paths);
  try {
    const q = (sql: string): number =>
      Object.values(db.prepare(sql).get() as Record<string, number>)[0]!;
    const meta = (key: string): string | null =>
      (db.prepare('SELECT value FROM meta WHERE key=?').get(key) as { value: string } | undefined)
        ?.value ?? null;
    io.out(`index        ${paths.dbPath} (${(statSync(paths.dbPath).size / 1e6).toFixed(0)} MB)\n`);
    io.out(`last update  ${meta('last_update') ?? 'never'}\n`);
    io.out(`sessions     ${q('SELECT count(DISTINCT session_id) FROM files')}\n`);
    io.out(
      `files        ${q('SELECT count(*) FROM files WHERE agent_id IS NULL')} main, ` +
        `${q('SELECT count(*) FROM files WHERE agent_id IS NOT NULL')} subagent, ` +
        `${q('SELECT count(*) FROM files WHERE missing=1')} gone from disk\n`,
    );
    io.out(
      `chunks       ${q('SELECT count(*) FROM chunks')} ` +
        `(${q('SELECT count(*) FROM chunks c JOIN files f ON f.id=c.file_id WHERE f.agent_id IS NULL')} main), ` +
        `${(q('SELECT coalesce(sum(length(text)),0) FROM chunks') / 1e6).toFixed(0)}M characters\n`,
    );
    const span = db.prepare('SELECT min(ts) AS lo, max(ts) AS hi FROM chunks').get() as {
      lo: string | null;
      hi: string | null;
    };
    io.out(`time span    ${none(span.lo)} .. ${none(span.hi)}\n`);
    try {
      const n = (
        db
          .prepare(
            'SELECT count(*) AS n FROM chunks c JOIN embeddings e ON e.hash=c.hash AND e.model=? AND e.dim=?',
          )
          .get(EMBED_MODEL, EMBED_DIM) as { n: number }
      ).n;
      io.out(`embeddings   ${n} chunks (${EMBED_MODEL}, ${EMBED_DIM}-d)\n`);
    } catch {
      // no embeddings table yet
    }
    try {
      const c = db
        .prepare('SELECT count(*) AS n, min(ts) AS lo, max(ts) AS hi FROM calls')
        .get() as {
        n: number;
        lo: string | null;
        hi: string | null;
      };
      const accounts = q('SELECT count(DISTINCT account_uuid) FROM calls');
      io.out(
        `calls        ${c.n} API requests, ${accounts} accounts, ${none(c.lo)} .. ${none(c.hi)}\n`,
      );
    } catch {
      io.out('calls        none (schema 1 index; the next update re-reads every transcript)\n');
    }
    const since = meta('reindex_in_progress');
    if (since)
      io.out(`re-read      started ${since}, not finished; the next update continues it\n`);
    return 0;
  } finally {
    db.close();
  }
};

// ---------------------------------------------------------------- arguments

const USAGE = `usage: modelboard-history update [--reindex] [-v]
       modelboard-history stats
       modelboard-history search QUERY [--project S] [--since D] [--until D] [--main-only]
                                 [--limit N] [--mode hybrid|fts|vec] [--json]
       modelboard-history search --show REF [--context N]
       modelboard-history embed [--limit N]
       modelboard-history bench N
`;

const intOption = (name: string, v: string): number => {
  if (!/^[+-]?[0-9]+$/.test(v))
    throw new CliExit(`${USAGE}error: argument ${name}: invalid int value: '${v}'`, 2);
  return Number(v);
};

const parse = (argv: string[], options: ParseArgsOptionsConfig) => {
  try {
    return parseArgs({ args: argv, options, allowPositionals: true, strict: true });
  } catch (e) {
    throw new CliExit(`${USAGE}error: ${(e as Error).message}`, 2);
  }
};

const searchMain = (paths: HistoryPaths, argv: string[], io: CliIo): number => {
  const { values, positionals } = parse(argv, {
    show: { type: 'string' },
    context: { type: 'string', default: '2' },
    project: { type: 'string' },
    since: { type: 'string' },
    until: { type: 'string' },
    'main-only': { type: 'boolean', default: false },
    limit: { type: 'string', default: '10' },
    mode: { type: 'string' },
    json: { type: 'boolean', default: false },
  });
  const v = values as Record<string, string | boolean | undefined>;
  const context = intOption('--context', v['context'] as string);
  const limit = intOption('--limit', v['limit'] as string);
  if (v['mode'] !== undefined && !['hybrid', 'fts', 'vec'].includes(v['mode'] as string)) {
    throw new CliExit(
      `${USAGE}error: argument --mode: invalid choice: '${v['mode'] as string}' (choose from hybrid, fts, vec)`,
      2,
    );
  }
  if (v['show']) return cmdShow(paths, v['show'] as string, context, io);
  if (!positionals.length) throw new CliExit(`${USAGE}error: give a query or --show REF`, 2);
  const queries = new IndexQueries(paths.dbPath);
  const db = openIndex(paths);
  const embedded = hasEmbeddings(db);
  db.close();
  let mode = (v['mode'] as SearchOptions['mode'] | undefined) ?? (embedded ? 'hybrid' : 'fts');
  if (mode !== 'fts' && !embedded) {
    io.err(
      'modelboard-history search: no embeddings yet (run `modelboard-history embed`); using fts\n',
    );
    mode = 'fts';
  }
  const query = positionals.join(' ');
  const base = {
    project: v['project'] as string | undefined,
    since: v['since'] as string | undefined,
    until: v['until'] as string | undefined,
    mainOnly: v['main-only'] as boolean,
    limit,
  };
  try {
    let result: { hits: CliHit[]; note: string | null };
    try {
      result = searchHits(queries, query, { ...base, mode }, io, paths.home);
    } catch (e) {
      if (!(e instanceof VecUnavailable)) throw e;
      io.err(`modelboard-history search: semantic ranking unavailable (${e.message}); using fts\n`);
      mode = 'fts';
      result = searchHits(queries, query, { ...base, mode }, io, paths.home);
    }
    if (v['json'])
      io.out(`${JSON.stringify({ mode, note: result.note, hits: result.hits }, null, 1)}\n`);
    else printHits(result.hits, result.note, io);
    return 0;
  } catch (e) {
    if (e instanceof IndexQueryError) throw new CliExit(e.message);
    throw e;
  } finally {
    queries.close();
  }
};

/** Runs embed.py `embed` or `bench` with the venv's python, in the foreground. */
const embedMain = (argv: string[], io: CliIo): number => {
  const script = embedScript(io.env);
  let python: string;
  try {
    python = embedPython(script, io, 'inherit');
  } catch (e) {
    if (e instanceof HistoryVenvError) throw new CliExit(`modelboard-history: ${e.message}`);
    throw e;
  }
  const r = spawnSync(python, [script, ...argv], { stdio: 'inherit', env: io.env });
  if (r.error) throw new CliExit(`modelboard-history: ${python}: ${r.error.message}`);
  if (r.signal) process.kill(process.pid, r.signal);
  return r.status ?? 1;
};

/** Runs `update`, `stats`, `search`, `embed` or `bench` and returns the exit status. */
export const main = (argv: string[], io: CliIo): number => {
  const paths = historyPaths(io.env);
  try {
    const [cmd, ...rest] = argv;
    if (cmd === 'search') return searchMain(paths, rest, io);
    if (cmd === 'update') {
      const { values } = parse(rest, {
        reindex: { type: 'boolean', default: false },
        verbose: { type: 'boolean', short: 'v', default: false },
      });
      return cmdUpdate(
        paths,
        { reindex: values['reindex'] === true, verbose: values['verbose'] === true },
        io,
      );
    }
    if (cmd === 'stats') {
      parse(rest, {});
      return cmdStats(paths, io);
    }
    if (cmd === 'embed' || cmd === 'bench') return embedMain(argv, io);
    throw new CliExit(`${USAGE}error: choose update, stats, search, embed or bench`, 2);
  } catch (e) {
    if (e instanceof CliExit) {
      io.err(`${e.message}\n`);
      return e.status;
    }
    throw e;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2), {
    env: process.env,
    out: (s) => void process.stdout.write(s),
    err: (s) => void process.stderr.write(s),
  });
}
