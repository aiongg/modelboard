import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = resolve(import.meta.dirname, '../../../scripts/install.sh');
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'modelboard-install-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

/** An executable `name` in a new folder of `home`; a node answers `-p` with its path or version. */
const fake = (folder: string, name: string, version?: string): string => {
  const dir = join(home, folder);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  const body =
    version === undefined
      ? 'exit 0'
      : `case "$2" in process.execPath) echo "$0" ;; *) echo ${version} ;; esac`;
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
};

/** Runs the installer to the point where it cannot reach its (nonexistent) hub. */
const install = (path: string[], usualDirs = '') => {
  // A PATH of its own, so a real node on this machine does not take part.
  fake('sysbin', 'systemctl');
  fake('sysbin', 'pnpm');
  for (const tool of [
    'sed',
    'awk',
    'sort',
    'head',
    'tail',
    'cut',
    'uname',
    'mkdir',
    'mv',
    'mktemp',
    'rm',
    'date',
    'curl',
    'tar',
    'bash',
    'hostname',
  ]) {
    const found = spawnSync('/bin/sh', ['-c', `command -v ${tool}`], {
      encoding: 'utf8',
    }).stdout.trim();
    if (found && !existsSync(join(home, 'sysbin', tool)))
      symlinkSync(found, join(home, 'sysbin', tool));
  }
  const run = spawnSync('/bin/sh', [script, 'AAAA-BBBB-CCCC'], {
    env: {
      HOME: home,
      SHELL: '/nonexistent',
      PATH: [...path, join(home, 'sysbin')].join(':'),
      MODELBOARD_HUB: 'http://127.0.0.1:1',
      MODELBOARD_NODE_DIRS: usualDirs,
      MODELBOARD_HOME: join(home, 'mb'),
      MODELBOARD_UNIT_DIR: join(home, 'units'),
    },
    encoding: 'utf8',
  });
  let env = '';
  try {
    env = readFileSync(join(home, 'mb', 'install.env'), 'utf8');
  } catch {
    // The installer stopped before writing it.
  }
  return { stderr: run.stderr, env };
};

describe('install.sh', () => {
  it('skips an old node shim for a newer node later on PATH or in a usual folder', () => {
    const shim = fake('shims', 'node', '23.7.0');
    const claude = fake('bin', 'claude');
    const later = fake('later', 'node', '25.1.0');
    const usual = fake('usual', 'node', '26.0.0');

    const onPath = install([join(home, 'shims'), join(home, 'bin'), join(home, 'later')]);
    expect(onPath.stderr).not.toContain('Node.js');
    expect(onPath.env).toContain(`NODE_BIN='${later}'`);
    expect(onPath.env).toContain(`CLAUDE_BIN='${claude}'`);
    expect(onPath.env).toContain(`SERVICE_PATH='${join(home, 'later')}:`);

    const inUsual = install([join(home, 'shims'), join(home, 'bin')], join(home, 'usual'));
    expect(inUsual.env).toContain(`NODE_BIN='${usual}'`);
    expect(shim).not.toBe(usual);
  });

  it('lists the nodes it found when none is new enough', () => {
    fake('shims', 'node', '23.7.0');
    fake('bin', 'claude');
    fake('other', 'node', '22.1.0');
    const { stderr, env } = install([join(home, 'shims'), join(home, 'bin'), join(home, 'other')]);
    expect(env).toBe('');
    expect(stderr).toContain('Node.js 24 or later');
    expect(stderr).toContain(`${join(home, 'shims', 'node')}: version 23.7.0`);
    expect(stderr).toContain(`${join(home, 'other', 'node')}: version 22.1.0`);
  });
});
