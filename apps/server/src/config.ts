import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { defaultSocketPath, isPostgresUrl, secretKeyFilePath } from '@modelboard/core';
import type { DatabaseConfig } from '@modelboard/core';
import { FALLBACK_MODELS, untildify } from '@modelboard/shared';
import type { ModelOption } from '@modelboard/shared';
import { z } from 'zod';
import { AUTH_MODES } from './http/auth.ts';
import type { AuthMode } from './http/auth.ts';

const repoRoot = resolve(import.meta.dirname, '../../..');

/** Empty strings (e.g. `STATIC_DIR=` in an env file) count as unset. */
const optionalString = z.preprocess((v) => (v === '' ? undefined : v), z.string().optional());

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8521),
  HOST: z.string().min(1).default('127.0.0.1'),
  DATABASE_PATH: optionalString,
  /** Not echoed in errors: it holds the password. */
  DATABASE_URL: optionalString.refine(
    (v) => v === undefined || isPostgresUrl(v),
    'expected a postgres:// or postgresql:// URL',
  ),
  DATABASE_POOL_SIZE: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1).optional(),
  ),
  STATIC_DIR: optionalString,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  AUTH_MODE: z.enum(AUTH_MODES).default('password'),
  XDG_CONFIG_HOME: optionalString,
  CLAUDE_ACCOUNT_CMD: optionalString,
  CLAUDE_BIN: optionalString,
  QUOTA_DIR: optionalString,
  QUOTA_REFRESH_CMD: optionalString,
  GH_BIN: optionalString,
  /** The contact URL a push service sees in VAPID requests (`mailto:` or `https:`). */
  PUSH_SUBJECT: optionalString,
  MODELBOARD_SECRET_KEY_FILE: optionalString,
  RG_BIN: optionalString,
  AGENT_HOST_SOCKET: optionalString,
  XDG_RUNTIME_DIR: optionalString,
  XDG_DATA_HOME: optionalString,
  MODELBOARD_HISTORY_DIR: optionalString,
  MODELBOARD_HISTORY_ROOTS: optionalString,
  SEARCH_HELPER: z.enum(['on', 'off']).default('on'),
  SEARCH_HELPER_MEMORY_MAX: optionalString,
});

export interface Config {
  port: number;
  host: string;
  /** `DATABASE_URL` when set, else the SQLite file `DATABASE_PATH`. */
  database: DatabaseConfig;
  /**
   * The SQLite database's folder (else the data folder under XDG_DATA_HOME): where a machine's
   * move to this hub is staged.
   */
  dataDir: string;
  /**
   * As a machine on SQLite: the file whose presence puts this instance in runner mode, beside the
   * database (the agent host reads the same one). Null on PostgreSQL, which never runs as one.
   */
  runnerModeFile: string | null;
  staticDir: string | undefined;
  logLevel: string;
  nodeEnv: 'development' | 'production' | 'test';
  authMode: AuthMode;
  /** Password hash and session secret (auth.json, mode 0600). */
  authFile: string;
  /**
   * The master key for stored secrets (secret.key). Beside auth.json, not beside the database, so a
   * database backup does not hold the key.
   */
  secretKeyFile: string;
  /** As a hub: the machines paired with this instance (paired-machines.json, mode 0600). */
  pairedMachinesFile: string;
  /** As a machine: the hub this instance is paired with (hub-link.json, mode 0600). */
  hubLinkFile: string;
  /** Projects and folder browsing are confined to this directory. */
  homeDir: string;
  claudeAccountCmd: string;
  /** The `claude` executable, for account sign-in: `CLAUDE_BIN`, else `claude` found on PATH. */
  claudeBin: string;
  /** Plan usage readings per Claude account (`<name>.json`, `<name>.history.jsonl`). */
  quotaDir: string;
  /** Run as `<cmd> refresh` to update old readings; off when the file is missing. */
  quotaRefreshCmd: string;
  /** The `gh` executable: `GH_BIN`, else `gh` found on PATH when it runs. */
  pushSubject: string;
  ghBin: string;
  /** The ripgrep executable for text search: `RG_BIN`, else `rg` found on PATH. */
  rgBin: string;
  agentHostSocket: string;
  /** The transcript index the history indexer keeps (read only here). */
  historyIndexPath: string;
  /** Folders project names are shown relative to (`MODELBOARD_HISTORY_ROOTS`, colon-separated). */
  historyRoots: string[];
  /** history/embed.py, run as the meaning-based search helper; null when turned off. */
  searchHelperScript: string | null;
  /**
   * The helper runs in its own systemd scope with this MemoryMax, so loading the model can't take
   * the api's memory; null runs it as a plain child (no systemd, or `none`).
   */
  searchHelperMemoryMax: string | null;
  /** Offered by /api/models while the agent host cannot be asked. */
  fallbackModels: readonly ModelOption[];
}

const nonEmpty = (v: string | undefined): string | undefined => (v === '' ? undefined : v);

/** `$XDG_CONFIG_HOME/modelboard`, default `~/.config/modelboard`. */
const configDir = (env: NodeJS.ProcessEnv): string =>
  join(nonEmpty(env['XDG_CONFIG_HOME']) ?? join(homedir(), '.config'), 'modelboard');

const configFilePath = (env: NodeJS.ProcessEnv, name: string): string => join(configDir(env), name);

export const authFilePath = (env: NodeJS.ProcessEnv): string => configFilePath(env, 'auth.json');

export const hubLinkPath = (env: NodeJS.ProcessEnv): string => configFilePath(env, 'hub-link.json');

/**
 * Where an instance keeps its machine pairings. An instance without auth is a throwaway one: it
 * keeps them beside its SQLite database, so it never holds the installed instance's machines'
 * credentials or dials its hub as the same machine.
 */
const machineFiles = (
  env: NodeJS.ProcessEnv,
  authMode: AuthMode,
  database: DatabaseConfig,
): Pick<Config, 'pairedMachinesFile' | 'hubLinkFile'> => {
  if (authMode !== 'disabled') {
    return {
      pairedMachinesFile: configFilePath(env, 'paired-machines.json'),
      hubLinkFile: hubLinkPath(env),
    };
  }
  const dir =
    database.dialect === 'sqlite'
      ? dirname(database.path)
      : join(configDir(env), 'unauthenticated');
  return {
    pairedMachinesFile: join(dir, 'paired-machines.json'),
    hubLinkFile: join(dir, 'hub-link.json'),
  };
};

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  if (e.AUTH_MODE === 'disabled' && e.NODE_ENV === 'production') {
    throw new Error('Invalid configuration:\n  AUTH_MODE: disabled is refused in production');
  }
  const home = homedir();
  let database: DatabaseConfig;
  if (e.DATABASE_URL) {
    database = { dialect: 'postgres', url: e.DATABASE_URL, poolSize: e.DATABASE_POOL_SIZE };
  } else {
    const path = e.DATABASE_PATH
      ? resolve(e.DATABASE_PATH)
      : resolve(repoRoot, 'data/modelboard.sqlite');
    mkdirSync(dirname(path), { recursive: true });
    database = { dialect: 'sqlite', path };
  }
  const dataDir =
    database.dialect === 'sqlite'
      ? dirname(database.path)
      : join(e.XDG_DATA_HOME ?? join(home, '.local/share'), 'modelboard');
  return {
    port: e.PORT,
    host: e.HOST,
    database,
    dataDir,
    runnerModeFile: database.dialect === 'sqlite' ? join(dataDir, 'runner-mode') : null,
    staticDir: e.STATIC_DIR ? resolve(e.STATIC_DIR) : undefined,
    logLevel: e.LOG_LEVEL,
    nodeEnv: e.NODE_ENV,
    authMode: e.AUTH_MODE,
    authFile: authFilePath(env),
    secretKeyFile: secretKeyFilePath(env),
    ...machineFiles(env, e.AUTH_MODE, database),
    homeDir: home,
    claudeAccountCmd: untildify(e.CLAUDE_ACCOUNT_CMD ?? '~/.local/bin/claude-account', home),
    claudeBin: e.CLAUDE_BIN ? untildify(e.CLAUDE_BIN, home) : 'claude',
    quotaDir: untildify(e.QUOTA_DIR ?? '~/.cache/claude-usage', home),
    quotaRefreshCmd: untildify(e.QUOTA_REFRESH_CMD ?? '~/.local/bin/claude-quota', home),
    pushSubject: e.PUSH_SUBJECT ?? 'mailto:push@modelboard.invalid',
    ghBin: e.GH_BIN ? untildify(e.GH_BIN, home) : 'gh',
    rgBin: e.RG_BIN ? untildify(e.RG_BIN, home) : 'rg',
    agentHostSocket: untildify(e.AGENT_HOST_SOCKET ?? defaultSocketPath(e.XDG_RUNTIME_DIR), home),
    historyIndexPath: join(
      untildify(
        e.MODELBOARD_HISTORY_DIR ??
          join(e.XDG_DATA_HOME ?? join(home, '.local/share'), 'modelboard', 'history'),
        home,
      ),
      'index.db',
    ),
    historyRoots: (e.MODELBOARD_HISTORY_ROOTS ?? '').split(':').filter((r) => r !== ''),
    searchHelperScript: e.SEARCH_HELPER === 'on' ? join(repoRoot, 'history', 'embed.py') : null,
    searchHelperMemoryMax:
      process.platform !== 'linux' || e.SEARCH_HELPER_MEMORY_MAX === 'none'
        ? null
        : (e.SEARCH_HELPER_MEMORY_MAX ?? '4G'),
    fallbackModels: FALLBACK_MODELS,
  };
};
