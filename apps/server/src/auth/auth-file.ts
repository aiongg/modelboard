import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import type { ScryptOptions } from 'node:crypto';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';

const scrypt = (password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scryptCallback(password, salt, KEY_LENGTH, options, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });

const KEY_LENGTH = 32;
const SCRYPT = { N: 32768, r: 8, p: 1 } as const;
const MAXMEM = 128 * 1024 * 1024;
export const PASSWORD_MIN_LENGTH = 8;

const Hex = z.string().regex(/^[0-9a-f]+$/);

/** Contents of auth.json (mode 0600). */
export const AuthRecord = z.object({
  alg: z.literal('scrypt'),
  N: z.number().int().positive(),
  r: z.number().int().positive(),
  p: z.number().int().positive(),
  salt: Hex,
  hash: Hex,
  /** Signs session cookies; a new password brings a new secret, signing out every device. */
  secret: Hex,
  updatedAt: z.string(),
});
export type AuthRecord = z.infer<typeof AuthRecord>;

export const createAuthRecord = async (password: string): Promise<AuthRecord> => {
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`Password must be at least ${PASSWORD_MIN_LENGTH} characters`);
  }
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, { ...SCRYPT, maxmem: MAXMEM });
  return {
    alg: 'scrypt',
    ...SCRYPT,
    salt: salt.toString('hex'),
    hash: hash.toString('hex'),
    secret: randomBytes(32).toString('hex'),
    updatedAt: new Date().toISOString(),
  };
};

export const verifyPassword = async (password: string, record: AuthRecord): Promise<boolean> => {
  let derived: Buffer;
  try {
    derived = await scrypt(password, Buffer.from(record.salt, 'hex'), {
      N: record.N,
      r: record.r,
      p: record.p,
      maxmem: MAXMEM,
    });
  } catch {
    return false;
  }
  const expected = Buffer.from(record.hash, 'hex');
  return derived.length === expected.length && timingSafeEqual(derived, expected);
};

export const writeAuthFile = async (path: string, record: AuthRecord): Promise<void> => {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
};

/**
 * Reads auth.json, re-reading only when its mtime changes, so a password set while the server
 * runs takes effect at once. A missing or malformed file means "no password configured".
 */
export class AuthFile {
  #cache: { mtimeMs: number; record: AuthRecord | null } | undefined;

  constructor(readonly path: string) {}

  async load(): Promise<AuthRecord | null> {
    let mtimeMs: number;
    try {
      mtimeMs = (await stat(this.path)).mtimeMs;
    } catch {
      this.#cache = undefined;
      return null;
    }
    if (this.#cache?.mtimeMs !== mtimeMs) {
      let record: AuthRecord | null = null;
      try {
        const parsed = AuthRecord.safeParse(JSON.parse(await readFile(this.path, 'utf8')));
        if (parsed.success) record = parsed.data;
      } catch {
        record = null;
      }
      this.#cache = { mtimeMs, record };
    }
    return this.#cache.record;
  }
}
