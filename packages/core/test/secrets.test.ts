import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectId } from '@modelboard/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AesGcmSecretCipher,
  createRepositories,
  loadSecretKeyFile,
  makeSecretUseCases,
  systemClock,
} from '../src/index.ts';
import { openTestDatabase, testDialects } from './database.ts';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'secrets-test-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const cipherAt = async (name: string): Promise<AesGcmSecretCipher> =>
  new AesGcmSecretCipher(await loadSecretKeyFile(join(dir, name)));

const PROJECT = randomUUID() as ProjectId;

describe.each(testDialects)('secret use cases (%s)', (dialect) => {
  const setup = async () => {
    const database = await openTestDatabase(dialect);
    const cipher = await cipherAt('keys-a');
    const secrets = makeSecretUseCases({
      repos: createRepositories(database.db),
      clock: systemClock,
      cipher,
    });
    return { database, cipher, secrets };
  };

  it('round-trips a value, lets a project override a global, and lists metadata only', async () => {
    const { database, secrets } = await setup();
    const globalId = randomUUID();
    const projectId = randomUUID();
    await secrets.set(globalId, {
      projectId: null,
      name: 'TOKEN',
      kind: 'value',
      value: 'global-v',
    });
    expect(await secrets.reveal(null, 'TOKEN')).toBe('global-v');
    expect(await secrets.reveal(PROJECT, 'TOKEN')).toBe('global-v');
    await secrets.set(projectId, {
      projectId: PROJECT,
      name: 'TOKEN',
      kind: 'value',
      value: 'project-v',
    });
    expect(await secrets.reveal(PROJECT, 'TOKEN')).toBe('project-v');
    expect(await secrets.reveal(null, 'TOKEN')).toBe('global-v');
    expect(await secrets.reveal(null, 'OTHER')).toBeUndefined();
    const list = await secrets.list();
    expect(list.map((s) => s.id).sort()).toEqual([globalId, projectId].sort());
    expect(JSON.stringify(list)).not.toContain('-v"');
    for (const s of list) expect(s).not.toHaveProperty('value');
    await secrets.remove(globalId);
    await secrets.remove(globalId);
    expect(await secrets.reveal(null, 'TOKEN')).toBeUndefined();
    await database.close();
  });

  it('stores an envelope, not the plaintext, and keeps created_at on a retry', async () => {
    const { database, cipher, secrets } = await setup();
    const id = randomUUID();
    const input = {
      projectId: null,
      name: 'KEY',
      kind: 'value',
      value: 'plain-text-value',
    } as const;
    await secrets.set(id, input);
    const first = await database.db.selectFrom('secrets').selectAll().executeTakeFirstOrThrow();
    expect(first.value).not.toContain('plain-text-value');
    expect(first.value.startsWith(`v1.${cipher.keyId}.`)).toBe(true);
    await secrets.set(id, input);
    const second = await database.db.selectFrom('secrets').selectAll().executeTakeFirstOrThrow();
    expect(second.created_at).toBe(first.created_at);
    await database.close();
  });

  it('refuses a second secret with the same name in a scope', async () => {
    const { database, secrets } = await setup();
    const input = { projectId: null, name: 'DUP', kind: 'value', value: 'x' } as const;
    await secrets.set(randomUUID(), input);
    await expect(secrets.set(randomUUID(), input)).rejects.toThrow(/conflicts/);
    await database.close();
  });

  it('fails to decrypt with another key or under another row id', async () => {
    const { database, cipher, secrets } = await setup();
    const id = randomUUID();
    await secrets.set(id, { projectId: null, name: 'K', kind: 'value', value: 'sealed' });
    const row = await database.db.selectFrom('secrets').selectAll().executeTakeFirstOrThrow();
    expect(cipher.decrypt(row.value, id)).toBe('sealed');
    expect(() => cipher.decrypt(row.value, randomUUID())).toThrow('could not decrypt secret');
    const other = await cipherAt('keys-b');
    expect(() => other.decrypt(row.value, id)).toThrow('unknown key');
    const tampered = row.value.slice(0, -2) + (row.value.endsWith('AA') ? 'BB' : 'AA');
    expect(() => cipher.decrypt(tampered, id)).toThrow('could not decrypt secret');
    await database.close();
  });
});

describe('secret key file', () => {
  it('creates the file with mode 0600 and loads the same key again', async () => {
    const path = join(dir, 'sub', 'created.key');
    const first = await loadSecretKeyFile(path);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(first.current.key).toHaveLength(32);
    const second = await loadSecretKeyFile(path);
    expect(second.current.id).toBe(first.current.id);
    expect(second.current.key.equals(first.current.key)).toBe(true);
  });

  it('keeps one key when several processes start at once', async () => {
    const path = join(dir, 'race.key');
    const rings = await Promise.all(Array.from({ length: 5 }, () => loadSecretKeyFile(path)));
    expect(new Set(rings.map((r) => r.current.id)).size).toBe(1);
  });

  it('refuses a file other users can read', async () => {
    const path = join(dir, 'open.key');
    await loadSecretKeyFile(path);
    await chmod(path, 0o644);
    await expect(loadSecretKeyFile(path)).rejects.toThrow(/mode 0600/);
  });

  it('refuses a malformed file without printing its content', async () => {
    const path = join(dir, 'bad.key');
    await writeFile(path, 'deadbeef not-a-valid-key-secretcontent\n', { mode: 0o600 });
    const err = await loadSecretKeyFile(path).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain(path);
    expect((err as Error).message).not.toContain('secretcontent');
    expect(await readFile(path, 'utf8')).toContain('secretcontent');
  });

  it('reads older keys after the first, which stays current', async () => {
    const a = await loadSecretKeyFile(join(dir, 'ring-a.key'));
    const b = await loadSecretKeyFile(join(dir, 'ring-b.key'));
    const lineOf = (r: typeof a): string => `${r.current.id} ${r.current.key.toString('base64')}\n`;
    const path = join(dir, 'ring.key');
    await writeFile(path, `${lineOf(a)}\n${lineOf(b)}`, { mode: 0o600 });
    const ring = await loadSecretKeyFile(path);
    expect(ring.current.id).toBe(a.current.id);
    const sealedByB = new AesGcmSecretCipher(b).encrypt('old', 'row');
    expect(new AesGcmSecretCipher(ring).decrypt(sealedByB, 'row')).toBe('old');
  });
});
