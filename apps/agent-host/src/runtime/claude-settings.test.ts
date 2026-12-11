import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readTranscriptRetention } from './claude-settings.ts';

describe('readTranscriptRetention', () => {
  let root: string;
  let userDir: string;
  let managed: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'retention-'));
    userDir = root;
    managed = join(root, 'managed.json');
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  const read = () => readTranscriptRetention([{ account: null, dir: userDir }], managed);

  it('defaults to 30 days when nothing is set', async () => {
    expect(await read()).toEqual([{ account: null, days: 30, persisted: true }]);
  });

  it('uses the directory setting', async () => {
    await writeFile(join(userDir, 'settings.json'), '{"cleanupPeriodDays": 7}');
    expect((await read())[0]?.days).toBe(7);
  });

  it('lets managed settings win', async () => {
    await writeFile(join(userDir, 'settings.json'), '{"cleanupPeriodDays": 7}');
    await writeFile(managed, '{"cleanupPeriodDays": 14}');
    expect((await read())[0]?.days).toBe(14);
  });

  it('counts unparsable files and invalid values as unset', async () => {
    await writeFile(join(userDir, 'settings.json'), '{nope');
    await writeFile(managed, '{"cleanupPeriodDays": "x"}');
    expect((await read())[0]?.days).toBe(30);
  });

  it('keeps the account name per directory', async () => {
    const out = await readTranscriptRetention([{ account: 'work', dir: userDir }], managed);
    expect(out[0]?.account).toBe('work');
  });
});
