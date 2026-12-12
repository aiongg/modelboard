/* eslint-disable @typescript-eslint/prefer-nullish-coalescing -- the port keeps Python's `or` (empty strings fall through) and indexes regex groups and arrays it has just checked */
// The on-disk schema of the transcript index and the paths it lives at. Existing index files and
// the vectors embed.py stores in them stay valid only while these match the files on disk, so
// change nothing here without bumping SCHEMA_VERSION or PARSER_VERSION. Erasable TypeScript only.

import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { realpathSync } from 'node:fs';

export const SCHEMA_VERSION = 2;
/** Bump when parsing, cleaning, redaction or chunking rules change: the next update re-reads every file. */
export const PARSER_VERSION = 3;

/** Chunk sizes in characters (code points; about 3.5-4 characters per token). */
export const TARGET = 1200; // close a chunk at the next turn boundary once it is this long
export const MAX = 1800; // never grow a chunk past this if it already has MIN characters
export const MIN = 400;
export const PIECE = 1400; // split a single message longer than MAX into pieces this long
export const MSG_CAP = 40000; // keep only the head of a message longer than this (pasted logs)

/** Vectors are the model's 768-d output cut to its first 256 dimensions and renormalised (embed.py). */
export const EMBED_MODEL = 'google/embeddinggemma-2';
export const EMBED_DIM = 256;

/** Python's os.path.expanduser for a leading ~. */
export const expandUser = (p: string): string =>
  p === '~' ? homedir() : p.startsWith('~/') ? join(homedir(), p.slice(2)) : p;

const real = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

export interface HistoryPaths {
  home: string;
  /** Transcripts folder, resolved through symlinks so accounts that link one folder share one index. */
  projects: string;
  dataDir: string;
  dbPath: string;
  excludeFile: string;
  slimBackupDir: string;
}

/** Paths from the environment. */
export const historyPaths = (env: NodeJS.ProcessEnv = process.env): HistoryPaths => {
  const home = homedir();
  const dataHome = env['XDG_DATA_HOME'] || join(home, '.local/share');
  const configDir = join(env['XDG_CONFIG_HOME'] || join(home, '.config'), 'modelboard');
  const dataDir = expandUser(
    env['MODELBOARD_HISTORY_DIR'] || join(dataHome, 'modelboard', 'history'),
  );
  return {
    home,
    projects: real(join(expandUser(env['CLAUDE_CONFIG_DIR'] || '~/.claude'), 'projects')),
    dataDir,
    dbPath: join(dataDir, 'index.db'),
    excludeFile: join(configDir, 'history-exclude'),
    slimBackupDir: join(dataHome, 'modelboard', 'slim-backup'),
  };
};

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS files(
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  project TEXT NOT NULL,          -- directory name under the projects folder
  cwd TEXT,
  session_id TEXT NOT NULL,       -- parent session for subagents
  agent_id TEXT,                  -- NULL for a main session
  agent_type TEXT,
  agent_desc TEXT,
  custom_title TEXT,
  ai_title TEXT,
  first_prompt TEXT,
  first_ts TEXT,
  last_ts TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  inode INTEGER,
  mtime REAL,
  offset INTEGER NOT NULL DEFAULT 0,  -- byte after the last complete line read
  tail_crc INTEGER,                   -- crc32 of the 64 bytes before offset
  next_seq INTEGER NOT NULL DEFAULT 0,
  pending TEXT,                       -- JSON pieces of the open (last) chunk
  missing INTEGER NOT NULL DEFAULT 0, -- file deleted from disk; chunks kept
  account_uuid TEXT,  -- last session-owner record; NULL in subagent files
  git_branch TEXT,    -- last gitBranch of a user or assistant record
  prs TEXT,           -- JSON [{n, url, repo}] from pr-link records
  derived_from TEXT,  -- JSON [{id, via}] from derived-from records
  compactions TEXT,   -- JSON [{ts, pre_tokens}] from compact_boundary records
  turns INTEGER,      -- owner messages
  model TEXT          -- model of the last API call
);
CREATE INDEX IF NOT EXISTS files_session ON files(session_id);
CREATE INDEX IF NOT EXISTS files_agent ON files(agent_id);
CREATE TABLE IF NOT EXISTS chunks(
  id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES files(id),
  seq INTEGER NOT NULL,
  open INTEGER NOT NULL DEFAULT 0,  -- last chunk of a file, rewritten as it grows
  uuid TEXT,                        -- record uuid of the first message
  ts TEXT,                          -- its timestamp (ISO 8601 UTC)
  text TEXT NOT NULL,
  hash TEXT NOT NULL,               -- sha256(text) hex
  UNIQUE(file_id, seq)
);
CREATE INDEX IF NOT EXISTS chunks_hash ON chunks(hash);
CREATE INDEX IF NOT EXISTS chunks_ts ON chunks(ts);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  text, content='chunks', content_rowid='id',
  tokenize='porter unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TABLE IF NOT EXISTS embeddings(
  hash TEXT PRIMARY KEY,   -- chunks.hash; rows whose hash no chunk has are deleted
  model TEXT NOT NULL,
  dim INTEGER NOT NULL,
  vec BLOB NOT NULL        -- dim float32 values, unit length
);
CREATE TABLE IF NOT EXISTS calls(
  id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES files(id),
  request_id TEXT NOT NULL,      -- requestId, else message.id
  ts TEXT NOT NULL,
  model TEXT,
  account_uuid TEXT,             -- latest session-owner before this call; NULL if none yet
  input INTEGER NOT NULL DEFAULT 0,
  output INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write_5m INTEGER NOT NULL DEFAULT 0,
  cache_write_1h INTEGER NOT NULL DEFAULT 0,
  web_search INTEGER NOT NULL DEFAULT 0,
  tools TEXT,                    -- JSON {tool name: count} of tool_use blocks in this call
  UNIQUE(file_id, request_id)
);
CREATE INDEX IF NOT EXISTS calls_ts ON calls(ts);
CREATE INDEX IF NOT EXISTS calls_file ON calls(file_id, ts);
CREATE TABLE IF NOT EXISTS usage_daily(
  day TEXT NOT NULL,             -- local date YYYY-MM-DD
  file_id INTEGER NOT NULL REFERENCES files(id),
  model TEXT NOT NULL DEFAULT '',
  account_uuid TEXT NOT NULL DEFAULT '',
  calls INTEGER, input INTEGER, output INTEGER, cache_read INTEGER,
  cache_write_5m INTEGER, cache_write_1h INTEGER,
  first_ts TEXT, last_ts TEXT,
  PRIMARY KEY(day, file_id, model, account_uuid)
);
`;

/** Columns added to files in schema 2; connect() adds them to an older index. */
export const FILES_V2_COLUMNS: readonly (readonly [string, string])[] = [
  ['account_uuid', 'TEXT'],
  ['git_branch', 'TEXT'],
  ['prs', 'TEXT'],
  ['derived_from', 'TEXT'],
  ['compactions', 'TEXT'],
  ['turns', 'INTEGER'],
  ['model', 'TEXT'],
];
export const JSON_LIST_COLUMNS = ['prs', 'derived_from', 'compactions'] as const;
/** files columns carried across incremental reads of a file. */
export const META_COLUMNS: readonly string[] = [
  'cwd',
  'custom_title',
  'ai_title',
  'first_prompt',
  'first_ts',
  'last_ts',
  ...FILES_V2_COLUMNS.map(([name]) => name),
];
