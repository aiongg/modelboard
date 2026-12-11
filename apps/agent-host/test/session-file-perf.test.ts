import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { SessionFileIndex } from '../src/runtime/session-file.ts';
import {
  assistantLine,
  bookkeeping,
  text,
  toolResultLine,
  toolUse,
  userLine,
} from './session-fixtures.ts';

const MB = 1024 * 1024;

/** Lines of one synthetic turn, about 25 KB, most of it in a tool result as in real files. */
const turn = (i: number): string[] => {
  const msg = `msg_${String(i)}`;
  const tool = `toolu_${String(i)}`;
  return [
    userLine(`prompt ${String(i)} `.repeat(20)),
    assistantLine(msg, text(`answer ${String(i)} `.repeat(120))),
    assistantLine(msg, toolUse(tool, 'Bash', { command: 'cat file '.repeat(40) })),
    toolResultLine(tool, `output line ${String(i)}\n`.repeat(1000)),
    ...bookkeeping(),
  ].map((l) => JSON.stringify(l) + '\n');
};

describe('SessionFileIndex performance', () => {
  it('parses a 45 MB file in under 1.5 s and a 10 KB append in under 20 ms', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'session-file-perf-'));
    try {
      const path = join(dir, 'big.jsonl');
      const parts: string[] = [];
      let size = 0;
      for (let i = 0; size < 45 * MB; i++) {
        for (const line of turn(i)) {
          parts.push(line);
          size += line.length;
        }
      }
      await writeFile(path, parts.join(''));
      const index = new SessionFileIndex(path);
      let start = performance.now();
      const full = await index.update();
      const fullMs = performance.now() - start;

      const append = [userLine('more'), assistantLine('msg_x', text('y'.repeat(9000)))]
        .map((l) => JSON.stringify(l) + '\n')
        .join('');
      await appendFile(path, append);
      start = performance.now();
      const step = await index.update();
      const appendMs = performance.now() - start;

      expect(full.bytesRead).toBeGreaterThan(45 * MB);
      expect(fullMs).toBeLessThan(1500);
      expect(step).toMatchObject({ linesParsed: 2 });
      expect(appendMs).toBeLessThan(20);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
