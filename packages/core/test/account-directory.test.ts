import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ClaudeAccountDirectory } from '../src/index.ts';

const scratch = mkdtempSync(join(tmpdir(), 'mb-accounts-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** A `claude-account` stand-in for one machine: `rows` are name and login (null: signed out). */
const machine = (id: string, rows: [string, string | null][]): ClaudeAccountDirectory => {
  const table = rows
    .map(([name, login]) =>
      login === null
        ? `  ${name} /h/${id}/${name} (not logged in)`
        : `  ${name} /h/${id}/${name} (logged in as ${login})`,
    )
    .join('\n');
  const script = join(scratch, `claude-account-${id}`);
  writeFileSync(
    script,
    [
      '#!/bin/sh',
      'case "$1" in',
      `  names) printf '%s\\n' ${rows.map(([n]) => n).join(' ')} ;;`,
      `  dir) echo "/h/${id}/$2" ;;`,
      `  *) cat <<'EOF'\n${table}\nEOF\n  ;;`,
      'esac',
    ].join('\n'),
  );
  chmodSync(script, 0o755);
  return new ClaudeAccountDirectory(script);
};

describe('ClaudeAccountDirectory references', () => {
  const hub = machine('hub', [
    ['a', 'One@example.test'],
    ['b', 'two@example.test'],
    ['c', null],
  ]);
  // The same logins on a paired machine, under other names.
  const laptop = machine('laptop', [
    ['work', 'two@example.test'],
    ['home', 'one@example.test'],
  ]);

  it('resolves an email, a name, and nothing for an unknown login', async () => {
    expect(await hub.resolve('one@example.test')).toBe('a');
    expect(await hub.resolve('c')).toBe('c');
    expect(await hub.resolve('three@example.test')).toBeNull();
    expect(await hub.resolve('zzz')).toBeNull();
  });

  it("finds each machine's own folder for one login", async () => {
    expect(await hub.configDir('two@example.test')).toBe('/h/hub/b');
    expect(await laptop.configDir('two@example.test')).toBe('/h/laptop/work');
    expect(await laptop.configDir('ONE@example.test')).toBe('/h/laptop/home');
    await expect(laptop.configDir('three@example.test')).rejects.toThrow();
  });

  it('still finds the folder of a name, as workers of earlier releases send', async () => {
    expect(await hub.configDir('b')).toBe('/h/hub/b');
    expect(await laptop.configDir('work')).toBe('/h/laptop/work');
  });
});
