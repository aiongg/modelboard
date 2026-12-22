import { accessSync, constants, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { defaultSocketPath, isPostgresUrl, secretKeyFilePath } from '@modelboard/core';
import type { DatabaseConfig } from '@modelboard/core';
import { DEFAULT_MAX_RUNNING_AGENTS, untildify } from '@modelboard/shared';
import { z } from 'zod';

/** The repo root in development, the release folder when built (`apps/agent-host/dist`). */
const repoRoot = resolve(import.meta.dirname, '../../..');

const SIZE_UNITS = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 } as const;
const SIZE = /^(\d+)([KMGT]?)$/;

/** Bytes of a size such as `4G`, `512M` or `1073741824` (powers of 1024, as systemd reads them). */
export const parseSize = (text: string): number | undefined => {
  const match = SIZE.exec(text.trim().toUpperCase());
  if (!match) return undefined;
  return Number(match[1]) * SIZE_UNITS[(match[2] ?? '') as keyof typeof SIZE_UNITS];
};

const Size = z
  .string()
  .refine((v) => parseSize(v) !== undefined, 'expected bytes or a size such as 4G or 512M');

/** Empty strings (e.g. `CLAUDE_BIN=` in an env file) count as unset. */
const optionalString = z.preprocess((v) => (v === '' ? undefined : v), z.string().optional());

const EnvSchema = z.object({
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
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CLAUDE_ACCOUNT_CMD: optionalString,
  QUOTA_DIR: optionalString,
  QUOTA_REFRESH_CMD: optionalString,
  CLAUDE_BIN: optionalString,
  GH_BIN: optionalString,
  CLAUDE_CONFIG_DIR: optionalString,
  XDG_CONFIG_HOME: optionalString,
  MODELBOARD_SECRET_KEY_FILE: optionalString,
  AGENT_HOST_SOCKET: optionalString,
  XDG_RUNTIME_DIR: optionalString,
  /** Seconds an agent's live session stays open after its last turn. */
  AGENT_IDLE_TIMEOUT: z.coerce
    .number()
    .int()
    .min(1)
    .default(15 * 60),
  /** This computer's limit while the settings give none (`Settings.maxRunningAgents`). */
  MAX_RUNNING_AGENTS: z.coerce.number().int().min(1).default(DEFAULT_MAX_RUNNING_AGENTS),
  /** Turns wait in `queued` while MemAvailable is below this. */
  MIN_FREE_MEMORY: Size.default('4G'),
  /**
   * `systemd`: each agent runs in its own user unit (the default except on macOS); `detached`: in
   * its own process group (the default on macOS); `inprocess`: inside the host (development).
   */
  WORKER_MODE: z.enum(['systemd', 'detached', 'inprocess']).optional(),
  /** Login shell workers start through: `/bin/zsh` on macOS, else `/usr/bin/zsh`. */
  WORKER_SHELL: optionalString,
  /** MemoryMax of each worker unit. */
  WORKER_MEMORY_MAX: Size.default('4G'),
  /** Release folder new workers run from, resolved at each start (e.g. the `current` link). */
  WORKER_RELEASE_DIR: optionalString,
  /** Directory of the worker sockets; defaults to `agents/` beside the host socket. */
  AGENT_SOCKETS_DIR: optionalString,
  PATH: optionalString,
});

export interface Config {
  /** The SQLite file; its folder also holds the worker logs and the runner-mode file. */
  databasePath: string;
  /** Its presence puts the host in runner mode (the hub's host runs the agents' tasks). */
  runnerModeFile: string;
  /** `DATABASE_URL` when set, else the SQLite file. */
  database: DatabaseConfig;
  logLevel: string;
  nodeEnv: 'development' | 'production' | 'test';
  homeDir: string;
  claudeAccountCmd: string;
  /** Plan usage readings per Claude account (`<name>.json`, `<name>.history.jsonl`). */
  quotaDir: string;
  /** Run as `<cmd> refresh` to update old readings; off when the file is missing. */
  quotaRefreshCmd: string;
  /** The system `claude` executable the Agent SDK runs. */
  claudeBin: string;
  /** The `gh` executable for GitHub windows: `GH_BIN`, else the first on PATH, else `gh`. */
  ghBin: string;
  /** Config directory of agents without an account: the inherited one, else `~/.claude`. */
  defaultClaudeConfigDir: string;
  /** Whether `CLAUDE_CONFIG_DIR` was set, so workers get it too. */
  claudeConfigDirSet: boolean;
  /** The host's PATH, which workers get too. */
  path: string | undefined;
  socketPath: string;
  /** Directory of the worker sockets, one `<agentId>.sock` per running agent. */
  agentSocketsDir: string;
  idleTimeoutMs: number;
  maxRunningAgents: number;
  minFreeMemoryBytes: number;
  /** The master key file for stored secrets; loaded by the steps that read secrets. */
  secretKeyFile: string;
  workerMode: 'systemd' | 'detached' | 'inprocess';
  workerShell: string;
  /** Output of detached workers, beside the database. */
  workerLogDir: string;
  workerMemoryMax: string;
  /** Possibly a symlink; resolve it when a worker starts. */
  workerReleaseDir: string;
  /** Real path of the release this process runs from. */
  releaseDir: string;
}

const isExecutable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** First `claude` on PATH; the interactive shell's `claude` may be a function, so ask PATH. */
export const findOnPath = (name: string, path: string | undefined): string | undefined =>
  (path ?? '')
    .split(delimiter)
    .filter((dir) => dir !== '')
    .map((dir) => join(dir, name))
    .find(isExecutable);

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  const home = homedir();
  const databasePath = e.DATABASE_PATH
    ? resolve(e.DATABASE_PATH)
    : resolve(repoRoot, 'data/modelboard.sqlite');
  mkdirSync(dirname(databasePath), { recursive: true });
  const claudeBin = e.CLAUDE_BIN ? untildify(e.CLAUDE_BIN, home) : findOnPath('claude', e.PATH);
  if (claudeBin === undefined) {
    throw new Error('Invalid configuration:\n  CLAUDE_BIN: no `claude` on PATH; set CLAUDE_BIN');
  }
  const socketPath = untildify(e.AGENT_HOST_SOCKET ?? defaultSocketPath(e.XDG_RUNTIME_DIR), home);
  const mac = process.platform === 'darwin';
  const database: DatabaseConfig = e.DATABASE_URL
    ? { dialect: 'postgres', url: e.DATABASE_URL, poolSize: e.DATABASE_POOL_SIZE }
    : { dialect: 'sqlite', path: databasePath };
  return {
    databasePath,
    runnerModeFile: join(dirname(databasePath), 'runner-mode'),
    database,
    logLevel: e.LOG_LEVEL,
    nodeEnv: e.NODE_ENV,
    homeDir: home,
    claudeAccountCmd: untildify(e.CLAUDE_ACCOUNT_CMD ?? '~/.local/bin/claude-account', home),
    quotaDir: untildify(e.QUOTA_DIR ?? '~/.cache/claude-usage', home),
    quotaRefreshCmd: untildify(e.QUOTA_REFRESH_CMD ?? '~/.local/bin/claude-quota', home),
    claudeBin,
    ghBin: e.GH_BIN ? untildify(e.GH_BIN, home) : (findOnPath('gh', e.PATH) ?? 'gh'),
    defaultClaudeConfigDir: e.CLAUDE_CONFIG_DIR
      ? untildify(e.CLAUDE_CONFIG_DIR, home)
      : join(home, '.claude'),
    claudeConfigDirSet: e.CLAUDE_CONFIG_DIR !== undefined,
    path: e.PATH,
    secretKeyFile: secretKeyFilePath(env),
    socketPath,
    agentSocketsDir: e.AGENT_SOCKETS_DIR
      ? untildify(e.AGENT_SOCKETS_DIR, home)
      : join(dirname(socketPath), 'agents'),
    idleTimeoutMs: e.AGENT_IDLE_TIMEOUT * 1000,
    maxRunningAgents: e.MAX_RUNNING_AGENTS,
    minFreeMemoryBytes: parseSize(e.MIN_FREE_MEMORY) ?? 0,
    workerMode: e.WORKER_MODE ?? (mac ? 'detached' : 'systemd'),
    workerShell: e.WORKER_SHELL
      ? untildify(e.WORKER_SHELL, home)
      : mac
        ? '/bin/zsh'
        : '/usr/bin/zsh',
    workerLogDir: join(dirname(databasePath), 'worker-logs'),
    workerMemoryMax: e.WORKER_MEMORY_MAX.trim().toUpperCase(),
    workerReleaseDir: e.WORKER_RELEASE_DIR ? untildify(e.WORKER_RELEASE_DIR, home) : repoRoot,
    releaseDir: realpathSync(repoRoot),
  };
};
