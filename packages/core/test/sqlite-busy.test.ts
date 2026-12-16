import type { Timestamp } from '@modelboard/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase, KyselyTransactionRunner, runMigrations } from '../src/index.ts';
import type { AppDatabase } from '../src/index.ts';

// Every agent worker, the agent host and the API open their own connection to one SQLite file.

const dirs: string[] = [];
const open: AppDatabase[] = [];

afterEach(async () => {
  for (const database of open.splice(0)) await database.db.destroy();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Two connections to one migrated database file, as two processes would hold. */
const twoConnections = async (): Promise<[AppDatabase, AppDatabase]> => {
  const dir = mkdtempSync(join(tmpdir(), 'modelboard-busy-'));
  dirs.push(dir);
  const path = join(dir, 'db.sqlite');
  const a = createDatabase({ dialect: 'sqlite', path });
  open.push(a);
  await runMigrations(a);
  const b = createDatabase({ dialect: 'sqlite', path });
  open.push(b);
  return [a, b];
};

const at = '2026-01-01T00:00:00.000Z' as Timestamp;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('SQLite transactions across connections', () => {
  it('wait for a write that commits between their read and their write', async () => {
    const [a, b] = await twoConnections();
    let read!: () => void;
    const hasRead = new Promise<void>((resolve) => (read = resolve));
    const first = new KyselyTransactionRunner(a).run(async (repos) => {
      await repos.settings.jobDone('a');
      read();
      // The other connection writes and commits here.
      await sleep(50);
      await repos.settings.markJobDone('a', at);
    });
    await hasRead;
    const second = new KyselyTransactionRunner(b).run((repos) =>
      repos.settings.markJobDone('b', at),
    );
    await Promise.all([first, second]);
    const check = new KyselyTransactionRunner(a);
    expect(await check.run((repos) => repos.settings.jobDone('a'))).toBe(true);
    expect(await check.run((repos) => repos.settings.jobDone('b'))).toBe(true);
  });

  it('say the database was busy when the lock stays taken', async () => {
    const [a, b] = await twoConnections();
    await sql`begin immediate`.execute(b.db);
    try {
      const run = new KyselyTransactionRunner(a, undefined, { busyWaitMs: 200 }).run((repos) =>
        repos.settings.markJobDone('a', at),
      );
      await expect(run).rejects.toThrow(/database was busy.*safe to repeat/i);
    } finally {
      await sql`rollback`.execute(b.db);
    }
  });
});
