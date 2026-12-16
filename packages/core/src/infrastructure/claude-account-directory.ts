import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { AccountName, isLoginEmail, NewAccountName, resolveAccountRef } from '@modelboard/shared';
import type { Account, AccountRef } from '@modelboard/shared';
import { InvalidInputError, NotFoundError, UnavailableError } from '../domain/errors.ts';
import type { AccountAdmin, AccountDirectory } from '../domain/ports.ts';

const run = promisify(execFile);

export interface ClaudeAccountDirectoryOptions {
  ttlMs?: number;
  timeoutMs?: number;
  now?: () => number;
}

interface Cached<T> {
  at: number;
  value: Promise<T>;
}

const IDENTITY = /\(logged in as ([^)]+)\)/;

interface AccountRow {
  active: boolean;
  identity: string | null;
  /** From `(logged in…)` or `(not logged in)`; null when the line says neither. */
  signedIn: boolean | null;
}

const signedInOf = (line: string): boolean | null =>
  line.includes('(not logged in)') ? false : line.includes('(logged in') ? true : null;

/**
 * Parses the table `claude-account` prints without arguments, e.g.
 * `* b   /home/me/.claude-b (logged in as me@example.com)`; `*` marks the active account.
 * Lines that aren't a name followed by an absolute path are skipped.
 */
export const parseAccountTable = (output: string): Map<string, AccountRow> => {
  const rows = new Map<string, AccountRow>();
  for (const line of output.split('\n')) {
    const trimmed = line.trim();
    const active = trimmed.startsWith('*');
    const [name = '', dir = ''] = (active ? trimmed.slice(1) : trimmed).trim().split(/\s+/);
    if (!AccountName.safeParse(name).success || !dir.startsWith('/')) continue;
    rows.set(name, {
      active,
      identity: IDENTITY.exec(trimmed)?.[1]?.trim() ?? null,
      signedIn: signedInOf(trimmed),
    });
  }
  return rows;
};

/**
 * Accounts from the `claude-account` command (run without a shell). Results are cached; a
 * failing command yields no accounts rather than an error.
 */
export class ClaudeAccountDirectory implements AccountDirectory, AccountAdmin {
  readonly #command: string;
  readonly #ttlMs: number;
  readonly #timeoutMs: number;
  readonly #now: () => number;
  #accounts: Cached<Account[]> | undefined;
  readonly #dirs = new Map<string, Cached<string>>();

  constructor(command: string, options: ClaudeAccountDirectoryOptions = {}) {
    this.#command = command;
    this.#ttlMs = options.ttlMs ?? 60_000;
    this.#timeoutMs = options.timeoutMs ?? 5_000;
    this.#now = options.now ?? Date.now;
  }

  #fresh<T>(cached: Cached<T> | undefined): cached is Cached<T> {
    return cached !== undefined && this.#now() - cached.at < this.#ttlMs;
  }

  async #run(args: string[], timeoutMs = this.#timeoutMs): Promise<string> {
    const { stdout } = await run(this.#command, args, {
      timeout: timeoutMs,
      encoding: 'utf8',
    });
    return stdout;
  }

  list(): Promise<Account[]> {
    if (!this.#fresh(this.#accounts)) {
      this.#accounts = { at: this.#now(), value: this.#load() };
    }
    return this.#accounts.value;
  }

  async #load(): Promise<Account[]> {
    const [names, table] = await Promise.all([
      this.#run(['names']).catch(() => ''),
      this.#run([]).catch(() => ''),
    ]);
    const rows = parseAccountTable(table);
    const listed = names
      .split('\n')
      .map((n) => n.trim())
      .filter((n) => AccountName.safeParse(n).success);
    return (listed.length > 0 ? listed : [...rows.keys()]).map((name) => ({
      name,
      label: name,
      identity: rows.get(name)?.identity ?? null,
      signedIn: rows.get(name)?.signedIn ?? null,
      active: rows.get(name)?.active ?? false,
    }));
  }

  /** `claude-account add` creates the account's folder; it does nothing more when it exists. */
  async add(name: string): Promise<void> {
    if (!NewAccountName.safeParse(name).success) {
      throw new InvalidInputError('Account names are lowercase letters, digits, - and _');
    }
    try {
      await this.#run(['add', name], 30_000);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      throw new UnavailableError(
        `claude-account add failed (${typeof code === 'number' || typeof code === 'string' ? `exit ${String(code)}` : 'no exit code'})`,
      );
    } finally {
      this.refresh();
    }
  }

  refresh(): void {
    this.#accounts = undefined;
    this.#dirs.clear();
  }

  /** The name of this machine's account `ref` points at (`resolveAccountRef`); null if none. */
  async resolve(ref: AccountRef): Promise<AccountName | null> {
    return resolveAccountRef(await this.list(), ref);
  }

  /**
   * A name is looked up directly, so a name `names` leaves out still finds its folder; an email
   * goes through `resolve`.
   */
  async configDir(ref: AccountRef): Promise<string> {
    if (!isLoginEmail(ref)) return this.#dirOf(ref);
    const name = await this.resolve(ref);
    if (name === null) throw new NotFoundError('account', ref);
    return this.#dirOf(name);
  }

  #dirOf(name: string): Promise<string> {
    const cached = this.#dirs.get(name);
    if (this.#fresh(cached)) return cached.value;
    const value = this.#loadDir(name);
    this.#dirs.set(name, { at: this.#now(), value });
    value.catch(() => this.#dirs.delete(name));
    return value;
  }

  async #loadDir(name: string): Promise<string> {
    if (!AccountName.safeParse(name).success) throw new NotFoundError('account', name);
    const dir = (await this.#run(['dir', name]).catch(() => '')).trim();
    if (dir === '') throw new NotFoundError('account', name);
    return dir;
  }
}
