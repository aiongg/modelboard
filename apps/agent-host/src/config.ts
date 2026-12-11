import { accessSync, constants, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { untildify } from '@modelboard/shared';
import { z } from 'zod';

const repoRoot = resolve(import.meta.dirname, '../../..');

/** Empty strings (e.g. `CLAUDE_BIN=` in an env file) count as unset. */
const optionalString = z.preprocess((v) => (v === '' ? undefined : v), z.string().optional());

const EnvSchema = z.object({
  DATABASE_PATH: optionalString,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CLAUDE_ACCOUNT_CMD: optionalString,
  CLAUDE_BIN: optionalString,
  CLAUDE_CONFIG_DIR: optionalString,
  AGENT_HOST_SOCKET: optionalString,
  XDG_RUNTIME_DIR: optionalString,
  /** Seconds an agent's live session stays open after its last turn. */
  AGENT_IDLE_TIMEOUT: z.coerce
    .number()
    .int()
    .min(1)
    .default(15 * 60),
  MAX_RUNNING_AGENTS: z.coerce.number().int().min(1).default(6),
  PATH: optionalString,
});

export interface Config {
  databasePath: string;
  logLevel: string;
  nodeEnv: 'development' | 'production' | 'test';
  homeDir: string;
  claudeAccountCmd: string;
  /** The system `claude` executable the Agent SDK runs. */
  claudeBin: string;
  /** Config directory of agents without an account: the inherited one, else `~/.claude`. */
  defaultClaudeConfigDir: string;
  socketPath: string;
  idleTimeoutMs: number;
  maxRunningAgents: number;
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
  const runtimeDir = e.XDG_RUNTIME_DIR ?? `/run/user/${String(process.getuid?.() ?? 0)}`;
  return {
    databasePath,
    logLevel: e.LOG_LEVEL,
    nodeEnv: e.NODE_ENV,
    homeDir: home,
    claudeAccountCmd: untildify(e.CLAUDE_ACCOUNT_CMD ?? '~/.local/bin/claude-account', home),
    claudeBin,
    defaultClaudeConfigDir: e.CLAUDE_CONFIG_DIR
      ? untildify(e.CLAUDE_CONFIG_DIR, home)
      : join(home, '.claude'),
    socketPath: untildify(
      e.AGENT_HOST_SOCKET ?? join(runtimeDir, 'modelboard', 'agent-host.sock'),
      home,
    ),
    idleTimeoutMs: e.AGENT_IDLE_TIMEOUT * 1000,
    maxRunningAgents: e.MAX_RUNNING_AGENTS,
  };
};
