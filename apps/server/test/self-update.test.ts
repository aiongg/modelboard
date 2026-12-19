import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HubRelease } from '../src/machines/link-protocol.ts';
import { retryDelayMs, SelfUpdater } from '../src/machines/self-update.ts';
import type { Release } from '../src/release.ts';

let root: string;
let release: Release;
let launched: string[];
let now: number;

/** A hub release made `later` seconds after this machine's. */
const hub = (id: string, later = 10): HubRelease => ({ id, time: 1000 + later });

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
  release = {
    id: 'aaaa',
    dir,
    installRoot: root,
    sourceArchive: join(dir, 'source.tar.gz'),
    time: 1000,
  };
  launched = [];
  now = 1_000_000;
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('self-update', () => {
  it('starts an update to a different hub release, and retries a failed one only after a delay', async () => {
    const u = updater();
    await u.consider(hub('aaaa', 0));
    await u.consider(null);
    await u.consider(hub('dev'));
    await u.consider(hub('../evil'));
    expect(launched).toEqual([]);

    await u.consider(hub('bbbb'));
    // The link coming up again soon after does not start another build.
    await u.consider(hub('bbbb'));
    expect(launched).toEqual(['bbbb']);

    // Still on aaaa after the delay: that update failed; try once more, then wait longer.
    now += retryDelayMs(1);
    await u.consider(hub('bbbb'));
    now += retryDelayMs(1);
    await u.consider(hub('bbbb'));
    expect(launched).toEqual(['bbbb', 'bbbb']);
    // A restart remembers the attempts.
    now += retryDelayMs(2);
    await updater().consider(hub('bbbb'));
    expect(launched).toEqual(['bbbb', 'bbbb', 'bbbb']);
    expect(JSON.parse(readFileSync(join(root, 'update.json'), 'utf8'))).toMatchObject({
      attempt: { release: 'bbbb', attempts: 3 },
    });

    // A newer hub release is tried right away.
    await u.consider(hub('cccc', 20));
    expect(launched.at(-1)).toBe('cccc');
  });

  it('reports an update that has not taken until the machine runs its release', async () => {
    expect(await updater().pending()).toBeNull();
    await updater().consider(hub('bbbb'));
    expect(await updater().pending()).toEqual({
      release: 'bbbb',
      attempts: 1,
      lastAttemptAt: new Date(now).toISOString(),
      nextAttemptAt: new Date(now + retryDelayMs(1)).toISOString(),
    });
    const bbbb = join(root, 'releases', 'bbbb');
    mkdirSync(bbbb);
    expect(await updater({ ...release, id: 'bbbb', dir: bbbb, time: 1010 }).pending()).toBeNull();
  });

  it('never moves to a release it cannot show to be later', async () => {
    const warnings: unknown[] = [];
    const logger = pino({ level: 'warn' }, { write: (line: string) => warnings.push(line) });
    const u = new SelfUpdater({
      release,
      logger,
      now: () => now,
      launch: (target) => launched.push(target),
    });
    // Earlier, as old, or without a time (a hub release from before releases carried one).
    await u.consider(hub('bbbb', -10));
    await u.consider(hub('bbbb', -10));
    await u.consider(hub('cccc', 0));
    await u.consider({ id: 'dddd', time: null });
    expect(launched).toEqual([]);
    // Each refusal is reported once.
    expect(warnings).toHaveLength(3);
    expect(JSON.parse(readFileSync(join(root, 'update.json'), 'utf8'))).toEqual({
      refused: 'dddd',
    });

    // A machine on a release without a time takes any release that has one.
    const untimed = updater({ ...release, time: null });
    await untimed.consider({ id: 'eeee', time: null });
    await untimed.consider(hub('eeee', -500));
    expect(launched).toEqual(['eeee']);
  });

  it('leaves checkouts and installs not made by the installer alone', async () => {
    await updater({
      id: 'dev',
      dir: root,
      installRoot: null,
      sourceArchive: null,
      time: null,
    }).consider(hub('bbbb'));
    rmSync(join(root, 'install.env'));
    await updater().consider(hub('bbbb'));
    expect(launched).toEqual([]);
  });
});
