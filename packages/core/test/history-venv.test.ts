import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ensureHistoryVenv,
  ensureHistoryVenvSync,
  scriptMetadataHash,
} from '../src/infrastructure/history/history-venv.ts';

const script = (deps: string, code = 'print(1)\n'): string =>
  `#!/usr/bin/env python3\n# /// script\n# dependencies = [\n#   ${deps}\n# ]\n# ///\n"""Doc."""\n${code}`;

describe('history venv', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'modelboard-venv-'));
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('hashes only the dependency block', () => {
    const base = scriptMetadataHash(script('"numpy>=2"'));
    expect(scriptMetadataHash(script('"numpy>=2"', 'print(2)\n'))).toBe(base);
    expect(scriptMetadataHash(script('"numpy>=3"'))).not.toBe(base);
    const embed = readFileSync(new URL('../../../history/embed.py', import.meta.url), 'utf8');
    expect(scriptMetadataHash(embed)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('builds once, reuses the venv, and rebuilds it when the dependencies change', async () => {
    // A stand-in for `uv sync --active`: makes $VIRTUAL_ENV/bin/python and counts its runs.
    const uv = join(dir, 'uv');
    const runs = join(dir, 'runs');
    writeFileSync(
      uv,
      `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
fs.appendFileSync(${JSON.stringify(runs)}, 'x');
const bin = path.join(process.env.VIRTUAL_ENV, 'bin');
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, 'python'), '');
`,
    );
    chmodSync(uv, 0o755);
    const py = join(dir, 'embed.py');
    const venv = join(dir, 'data', 'history-venv');
    const count = () => (existsSync(runs) ? readFileSync(runs, 'utf8').length : 0);

    writeFileSync(py, script('"numpy>=2"'));
    expect(ensureHistoryVenvSync({ script: py, dir: venv, uv })).toBe(join(venv, 'bin', 'python'));
    expect(await ensureHistoryVenv({ script: py, dir: venv, uv })).toBe(
      join(venv, 'bin', 'python'),
    );
    expect(count()).toBe(1);

    writeFileSync(py, script('"numpy>=3"'));
    await ensureHistoryVenv({ script: py, dir: venv, uv });
    expect(count()).toBe(2);
    // No lock, temp or replaced venv is left next to it.
    expect(readdirSync(join(dir, 'data'))).toEqual(['history-venv']);

    writeFileSync(py, script('"numpy>=4"'));
    expect(() => ensureHistoryVenvSync({ script: py, dir: venv, uv: join(dir, 'no-uv') })).toThrow(
      /needs uv/,
    );
  });
});
