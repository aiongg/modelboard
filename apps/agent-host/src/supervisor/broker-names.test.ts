import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentId } from '@modelboard/shared';
import pino from 'pino';
import { afterEach, expect, it } from 'vitest';
import { BrokerNames } from './broker-names.ts';

const id = '00000000-0000-4000-8000-000000000001' as AgentId;
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

it('writes the label to the unit’s file, rewrites it on a rename and removes it', async () => {
  const runtimeDir = await mkdtemp(join(tmpdir(), 'names-'));
  dirs.push(runtimeDir);
  let label = 'Fix login — MB-1 Login';
  const names = new BrokerNames({
    runtimeDir,
    describe: () => Promise.resolve(label),
    logger: pino({ level: 'silent' }),
  });
  const file = join(runtimeDir, 'build-broker', 'names', `modelboard-agent-${id}.service`);

  names.track(id);
  await names.write(id);
  expect(await readFile(file, 'utf8')).toBe('Fix login — MB-1 Login\n');

  label = 'Renamed';
  await names.write(id);
  expect(await readFile(file, 'utf8')).toBe('Renamed\n');

  names.untrack(id);
  await new Promise((r) => setTimeout(r, 50));
  expect(await readdir(join(runtimeDir, 'build-broker', 'names'))).toEqual([]);
});

it('writes nothing without a runtime dir', async () => {
  const names = new BrokerNames({
    runtimeDir: undefined,
    describe: () => Promise.resolve('x'),
    logger: pino({ level: 'silent' }),
  });
  names.track(id);
  await names.write(id);
});
