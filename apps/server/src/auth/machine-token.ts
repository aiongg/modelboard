import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const TOKEN = /^[0-9a-f]{64}$/;

export const writeMachineToken = async (path: string): Promise<void> => {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${randomBytes(32).toString('hex')}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
};

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

/** `Authorization: Bearer <token>` → the token; null without a bearer header. */
export const readBearer = (header: string | undefined): string | null => {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header ?? '');
  return match?.[1] ?? null;
};

/**
 * The machine-token file, re-read only when its mtime changes, so a new token takes effect at
 * once. A missing or malformed file means no token is accepted.
 */
export class MachineTokenFile {
  #cache: { mtimeMs: number; token: string | null } | undefined;

  constructor(readonly path: string) {}

  async load(): Promise<string | null> {
    let mtimeMs: number;
    try {
      mtimeMs = (await stat(this.path)).mtimeMs;
    } catch {
      this.#cache = undefined;
      return null;
    }
    if (this.#cache?.mtimeMs !== mtimeMs) {
      let token: string | null = null;
      try {
        const text = (await readFile(this.path, 'utf8')).trim();
        if (TOKEN.test(text)) token = text;
      } catch {
        token = null;
      }
      this.#cache = { mtimeMs, token };
    }
    return this.#cache.token;
  }

  async verify(candidate: string): Promise<boolean> {
    const token = await this.load();
    // Hashing first makes the comparison constant-time whatever the candidate's length.
    return token !== null && timingSafeEqual(digest(token), digest(candidate));
  }
}
