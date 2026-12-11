import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeQuotaFiles, quotaWindow, readHistoryTail } from '../src/index.ts';

const T = 1_800_000_000;
const iso = (s: number) => new Date(s * 1000).toISOString();

describe('quotaWindow', () => {
  const reset = T + 3600;
  const point = (t: number, h5: number, h5r = reset) => ({ t, h5, h5r, d7: null, d7r: null });

  it('measures the burn over the last 30 min of the same window and projects the run-out', () => {
    const history = [
      point(T - 7200, 5, reset - 18_000), // an earlier window
      point(T - 3000, 20),
      point(T - 2000, 30), // last point at least 30 min old
      point(T - 600, 45),
    ];
    const w = quotaWindow({ used_percentage: 50, resets_at: reset }, T, history, 'h5');
    // 20 points over 2000 s = 36 %/h; 50 left run out in 5000 s, before the reset.
    expect(w?.burnPerHour).toBeCloseTo(36);
    expect(w?.burnMinutes).toBe(33);
    expect(w?.runsOutAt).toBe(iso(T + 5000));
    expect(w?.resetsAt).toBe(iso(reset));
  });

  it('falls back to the window’s first point, and gives no rate over a short span', () => {
    const w = quotaWindow({ used_percentage: 50, resets_at: reset }, T, [point(T - 900, 40)], 'h5');
    expect(w?.burnPerHour).toBeCloseTo(40);
    const short = quotaWindow(
      { used_percentage: 50, resets_at: reset },
      T,
      [point(T - 300, 40)],
      'h5',
    );
    expect(short).toMatchObject({ usedPercent: 50, burnPerHour: null, runsOutAt: null });
    expect(quotaWindow(undefined, T, [], 'h5')).toBeNull();
  });
});

describe('quota files', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'quota-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const reading = (configDir: string, writtenAt: number, used: number) =>
    JSON.stringify({
      account: 'x',
      config_dir: configDir,
      written_at: writtenAt,
      rate_limits: { seven_day: { used_percentage: used, resets_at: T + 86_400 } },
    });

  it('reads only the tail of a long history, back to the lookback', async () => {
    const path = join(dir, 'h.history.jsonl');
    const lines = Array.from({ length: 20_000 }, (_, i) =>
      JSON.stringify({ t: T - 20_000 * 60 + i * 60, d7: i / 1000, d7r: T + 86_400 }),
    );
    writeFileSync(path, ['not json', ...lines].join('\n') + '\n');
    const tail = await readHistoryTail(path, T - 3600);
    expect(tail.length).toBeLessThan(2000);
    expect(tail[0]?.t).toBeLessThanOrEqual(T - 3600);
    expect(tail.at(-1)?.t).toBe(T - 60);
  });

  it('matches readings to accounts by config dir and refreshes old ones in the background', async () => {
    const marker = join(dir, 'ran');
    const command = join(dir, 'refresh.sh');
    writeFileSync(command, `#!/bin/sh\necho "$1" >> '${marker}'\n`);
    chmodSync(command, 0o755);
    const workDir = join(dir, 'cfg-work');
    mkdirSync(workDir);
    writeFileSync(
      join(workDir, '.claude.json'),
      JSON.stringify({ projects: {}, oauthAccount: { accountUuid: 'u-work', emailAddress: 'w' } }),
    );
    writeFileSync(join(dir, 'other-name.json'), reading(`${workDir}/`, T - 600, 40));
    writeFileSync(join(dir, 'broken.json'), '{');
    let now = T * 1000;
    const files = new ClaudeQuotaFiles(dir, { refreshCommand: command, now: () => now });

    const work = [{ name: 'work', identity: 'w@example.com', configDir: workDir }];
    const first = await files.read([
      ...work,
      // Not signed in: no UUID and no reading, which alone would not start a refresh.
      { name: 'home', identity: null, configDir: join(dir, 'cfg-home') },
      { name: 'gone', identity: null, configDir: null },
    ]);
    expect(first.quota).toEqual([
      {
        account: 'work',
        accountUuid: 'u-work',
        identity: 'w@example.com',
        reading: {
          readAt: iso(T - 600),
          fiveHour: null,
          weekly: {
            usedPercent: 40,
            resetsAt: iso(T + 86_400),
            burnPerHour: null,
            burnMinutes: null,
            runsOutAt: null,
          },
        },
      },
      { account: 'home', accountUuid: null, identity: null, reading: null },
      { account: 'gone', accountUuid: null, identity: null, reading: null },
    ]);
    expect(first.refreshing).toBe(true);

    const ran = () => {
      try {
        return readFileSync(marker, 'utf8');
      } catch {
        return '';
      }
    };
    await expect.poll(ran).toBe('refresh\n');
    // Still old, but a refresh ran a minute ago.
    now += 60_000;
    await expect.poll(async () => (await files.read(work)).refreshing).toBe(false);
    expect(ran()).toBe('refresh\n');
  });
});
