import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { AccountUuidReader } from '../domain/transcript-index.ts';

const TTL_MS = 5 * 60_000;
const ClaudeJson = z.object({
  oauthAccount: z.object({ accountUuid: z.string().min(1).optional() }).nullish(),
});

/**
 * Account UUIDs: `oauthAccount.accountUuid` in `<configDir>/.claude.json`, the one field read
 * from it. Cached, since the file is large; null when it is missing or has none.
 */
export class ClaudeAccountUuids implements AccountUuidReader {
  readonly #now: () => number;
  readonly #cache = new Map<string, { at: number; value: Promise<string | null> }>();

  constructor(options: { now?: () => number } = {}) {
    this.#now = options.now ?? Date.now;
  }

  uuidOf(configDir: string): Promise<string | null> {
    const key = resolve(configDir);
    const cached = this.#cache.get(key);
    if (cached !== undefined && this.#now() - cached.at < TTL_MS) return cached.value;
    const value = readFile(join(key, '.claude.json'), 'utf8')
      .then(
        (text) => ClaudeJson.safeParse(JSON.parse(text)).data?.oauthAccount?.accountUuid ?? null,
      )
      .catch(() => null);
    this.#cache.set(key, { at: this.#now(), value });
    return value;
  }
}
