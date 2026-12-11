import type { SlashCommand } from '@modelboard/shared';
import type { Logger } from 'pino';

const KEEP_MS = 5 * 60_000;
const RETRY_AFTER_FAILURE_MS = 30_000;

interface Entry {
  commands: Promise<SlashCommand[]>;
  /** Null while loading. */
  expiresAt: number | null;
}

/**
 * Slash commands per folder and account, kept for a few minutes so new skills show up soon.
 * Empty while they cannot be listed.
 */
export class CommandCatalog {
  readonly #load: (cwd: string, account: string | null) => Promise<SlashCommand[]>;
  readonly #logger: Logger;
  readonly #now: () => number;
  readonly #entries = new Map<string, Entry>();

  constructor(
    load: (cwd: string, account: string | null) => Promise<SlashCommand[]>,
    logger: Logger,
    now: () => number = Date.now,
  ) {
    this.#load = load;
    this.#logger = logger;
    this.#now = now;
  }

  list(cwd: string, account: string | null): Promise<SlashCommand[]> {
    const key = JSON.stringify([cwd, account]);
    const kept = this.#entries.get(key);
    if (kept && (kept.expiresAt === null || this.#now() < kept.expiresAt)) return kept.commands;
    const entry: Entry = { commands: Promise.resolve([]), expiresAt: null };
    entry.commands = this.#load(cwd, account).then(
      (commands) => {
        entry.expiresAt = this.#now() + KEEP_MS;
        return commands;
      },
      (err: unknown) => {
        this.#logger.warn({ err, cwd }, 'listing slash commands failed');
        entry.expiresAt = this.#now() + RETRY_AFTER_FAILURE_MS;
        return [];
      },
    );
    this.#entries.set(key, entry);
    return entry.commands;
  }
}
