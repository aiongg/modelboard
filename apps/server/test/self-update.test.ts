import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { retryDelayMs, SelfUpdater } from '../src/machines/self-update.ts';
import type { Release } from '../src/release.ts';

let root: string;
let release: Release;
let launched: string[];
let now: number;

const updater = (r: Release = release): SelfUpdater =>
  new SelfUpdater({
    release: r,
    logger: pino({ level: 'silent' }),
    now: () => now,
    launch: (target) => launched.push(target),
  });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'modelboard-install-'));
  const dir = join(root, 'releases', 'aaaa');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, 'install.env'), "NODE_BIN='/usr/bin/node'\n");
  release = { id: 'aaaa', dir, installRoot: root, sourceArchive: join(dir, 'source.tar.gz') };
  launched = [];
  now = 1_000_000;
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('self-update', () => {
  it('starts an update to a different hub release, and retries a failed one only after a delay', async () => {
    const u = updater();
    await u.consider('aaaa');
    await u.consider(null);
    await u.consider('dev');
    await u.consider('../evil');
    expect(launched).toEqual([]);

    await u.consider('bbbb');
    // The link coming up again soon after does not start another build.
    await u.consider('bbbb');
    expect(launched).toEqual(['bbbb']);

    // Still on aaaa after the delay: that update failed; try once more, then wait longer.
    now += retryDelayMs(1);
    await u.consider('bbbb');
    now += retryDelayMs(1);
    await u.consider('bbbb');
    expect(launched).toEqual(['bbbb', 'bbbb']);
    // A restart remembers the attempts.
    now += retryDelayMs(2);
    await updater().consider('bbbb');
    expect(launched).toEqual(['bbbb', 'bbbb', 'bbbb']);
    expect(JSON.parse(readFileSync(join(root, 'update.json'), 'utf8'))).toMatchObject({
      release: 'bbbb',
      attempts: 3,
    });

    // A newer hub release is tried right away.
    await u.consider('cccc');
    expect(launched.at(-1)).toBe('cccc');
  });

  it('leaves checkouts and installs not made by the installer alone', async () => {
    await updater({ id: 'dev', dir: root, installRoot: null, sourceArchive: null }).consider(
      'bbbb',
    );
    rmSync(join(root, 'install.env'));
    await updater().consider('bbbb');
    expect(launched).toEqual([]);
  });
});
