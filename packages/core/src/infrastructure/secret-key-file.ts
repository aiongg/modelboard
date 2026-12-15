import { randomBytes } from 'node:crypto';
import { chmod, link, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { untildify } from '@modelboard/shared';

/** The master keys. The first one seals new secrets; the others only open older ones. */
export interface SecretKeyRing {
  current: { id: string; key: Buffer };
  all: ReadonlyMap<string, Buffer>;
}

/**
 * Where the master key lives: `MODELBOARD_SECRET_KEY_FILE`, else `secret.key` beside auth.json.
 * Not beside the database, so a database backup does not hold the key.
 */
export const secretKeyFilePath = (env: NodeJS.ProcessEnv): string => {
  const explicit = env['MODELBOARD_SECRET_KEY_FILE'];
  if (explicit) return resolve(untildify(explicit, homedir()));
  const xdg = env['XDG_CONFIG_HOME'];
  const base = xdg !== undefined && xdg !== '' ? xdg : join(homedir(), '.config');
  return join(base, 'modelboard', 'secret.key');
};

const LINE = /^([0-9a-f]{8}) ([A-Za-z0-9+/]{43}=)$/;

const createKeyFile = async (path: string): Promise<void> => {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const keyId = randomBytes(4).toString('hex');
  const tmp = join(dir, `key-${randomBytes(6).toString('hex')}.tmp`);
  try {
    await writeFile(tmp, `${keyId} ${randomBytes(32).toString('base64')}\n`, {
      mode: 0o600,
      flag: 'wx',
    });
    await chmod(tmp, 0o600);
    // A hard link fails when the file exists, so concurrent first starts all end up with one key.
    await link(tmp, path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
};

const refuse = (path: string, reason: string): Error =>
  new Error(`Secret key file ${path} refused: ${reason}`);

/** Reads the key file, creating it with a fresh key when missing. Refusals never name a key. */
export const loadSecretKeyFile = async (path: string): Promise<SecretKeyRing> => {
  let info = await stat(path).catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  });
  if (!info) {
    await createKeyFile(path);
    info = await stat(path);
  }
  if (!info.isFile()) throw refuse(path, 'not a regular file');
  if ((info.mode & 0o077) !== 0) throw refuse(path, 'must be mode 0600');
  if (process.getuid && info.uid !== process.getuid()) {
    throw refuse(path, 'must be owned by the user running this process');
  }
  const lines = (await readFile(path, 'utf8'))
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (lines.length === 0) throw refuse(path, 'no keys');
  const all = new Map<string, Buffer>();
  let current: { id: string; key: Buffer } | undefined;
  for (const [i, line] of lines.entries()) {
    const match = LINE.exec(line);
    const key = match ? Buffer.from(match[2] ?? '', 'base64') : undefined;
    if (!match?.[1] || key?.length !== 32) {
      throw refuse(path, `line ${i + 1} is not "<8 hex chars> <base64 of 32 bytes>"`);
    }
    all.set(match[1], key);
    current ??= { id: match[1], key };
  }
  if (!current) throw refuse(path, 'no keys');
  return { current, all };
};
