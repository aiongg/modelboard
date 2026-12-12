import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { UnavailableError } from '../domain/errors.ts';
import type { AccountAuth, AuthStatus } from '../domain/ports.ts';

const run = promisify(execFile);

/**
 * The environment for running `claude` on one account: the server's own, without the markers
 * that would make the CLI think it runs inside a Claude Code session.
 */
export const claudeEnv = (
  configDir: string,
  extra: Record<string, string> = {},
): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra, CLAUDE_CONFIG_DIR: configDir };
  delete env['CLAUDECODE'];
  delete env['CLAUDE_CODE_ENTRYPOINT'];
  return env;
};

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value !== '' ? value.slice(0, max) : null;

/**
 * Reads `claude auth status` (JSON). Only `loggedIn`, `email` and `subscriptionType` are taken;
 * null when there is no JSON object to read.
 */
export const parseAuthStatus = (output: string): AuthStatus | null => {
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    const json: unknown = JSON.parse(output.slice(start, end + 1));
    if (typeof json !== 'object' || json === null) return null;
    const status = json as Record<string, unknown>;
    return {
      loggedIn: status['loggedIn'] === true,
      email: text(status['email'], 200),
      plan: text(status['subscriptionType'], 40),
    };
  } catch {
    return null;
  }
};

interface Cached {
  at: number;
  value: Promise<AuthStatus | null>;
}

export interface ClaudeAuthOptions {
  ttlMs?: number;
  timeoutMs?: number;
  now?: () => number;
}

/** `claude auth status` and `logout` per config dir, run without a shell. */
export class ClaudeAuth implements AccountAuth {
  readonly #claudeBin: string;
  readonly #ttlMs: number;
  readonly #timeoutMs: number;
  readonly #now: () => number;
  readonly #cache = new Map<string, Cached>();

  constructor(claudeBin: string, options: ClaudeAuthOptions = {}) {
    this.#claudeBin = claudeBin;
    this.#ttlMs = options.ttlMs ?? 60_000;
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#now = options.now ?? Date.now;
  }

  status(configDir: string): Promise<AuthStatus | null> {
    const hit = this.#cache.get(configDir);
    if (hit !== undefined && this.#now() - hit.at < this.#ttlMs) return hit.value;
    const value = run(this.#claudeBin, ['auth', 'status', '--json'], {
      env: claudeEnv(configDir),
      timeout: this.#timeoutMs,
      encoding: 'utf8',
    }).then(
      ({ stdout }) => parseAuthStatus(stdout),
      // Signed out exits 1 and still prints the JSON.
      (error: unknown) => {
        const { stdout } = error as { stdout?: unknown };
        return parseAuthStatus(typeof stdout === 'string' ? stdout : '');
      },
    );
    this.#cache.set(configDir, { at: this.#now(), value });
    return value;
  }

  forget(configDir: string): void {
    this.#cache.delete(configDir);
  }

  async logout(configDir: string): Promise<void> {
    try {
      await run(this.#claudeBin, ['auth', 'logout'], {
        env: claudeEnv(configDir),
        timeout: this.#timeoutMs,
        encoding: 'utf8',
      });
    } catch {
      throw new UnavailableError('claude auth logout failed');
    } finally {
      this.forget(configDir);
    }
  }
}
