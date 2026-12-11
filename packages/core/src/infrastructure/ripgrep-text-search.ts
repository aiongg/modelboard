import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { z } from 'zod';
import { NotFoundError, UnavailableError } from '../domain/errors.ts';
import type { TextSearch, TextSearchHit, TextSearchOptions } from '../domain/ports.ts';

const RgMatch = z.looseObject({
  type: z.literal('match'),
  data: z.looseObject({
    // Paths and lines that are not valid UTF-8 come as `bytes` instead and are skipped.
    path: z.looseObject({ text: z.string() }),
    lines: z.looseObject({ text: z.string() }),
    line_number: z.number().int().min(1),
    submatches: z.array(z.looseObject({ start: z.number().int(), end: z.number().int() })),
  }),
});

/** A `match` line of `rg --json` as a hit, or null for any other line. */
export const parseRgLine = (line: string): TextSearchHit | null => {
  if (!line.startsWith('{"type":"match"')) return null;
  let parsed;
  try {
    parsed = RgMatch.safeParse(JSON.parse(line));
  } catch {
    return null;
  }
  if (!parsed.success) return null;
  const { path, lines, line_number: lineNumber, submatches } = parsed.data.data;
  const text = lines.text.replace(/\r?\n$/, '');
  // rg counts bytes; the client counts UTF-16 units.
  const bytes = Buffer.from(text, 'utf8');
  const units = (offset: number): number =>
    bytes.subarray(0, Math.min(offset, bytes.length)).toString('utf8').length;
  return {
    path: path.text.startsWith('./') ? path.text.slice(2) : path.text,
    line: lineNumber,
    text,
    ranges: submatches
      .map((m): [number, number] => [units(m.start), units(m.end)])
      .filter(([from, to]) => from < to),
  };
};

export interface RipgrepOptions {
  timeoutMs?: number;
  /** Larger files are skipped (`rg --max-filesize`). */
  maxFileSize?: string;
}

/** Output kept from one search at most; past it the search stops, as if cut short. */
const MAX_OUTPUT = 32 * 1024 * 1024;

/**
 * Text search with ripgrep, run without a shell from the searched folder. Hidden files are
 * searched; `.git`, `node_modules` and `target` folders and what git ignores are not.
 * Results come in path order. A search that runs out of time returns what it found so far.
 */
export class RipgrepTextSearch implements TextSearch {
  readonly #bin: string;
  readonly #timeoutMs: number;
  readonly #maxFileSize: string;

  constructor(bin = 'rg', options: RipgrepOptions = {}) {
    this.#bin = bin;
    this.#timeoutMs = options.timeoutMs ?? 5_000;
    this.#maxFileSize = options.maxFileSize ?? '1M';
  }

  search(
    root: string,
    query: string,
    options: TextSearchOptions,
  ): Promise<{ hits: TextSearchHit[]; truncated: boolean }> {
    const args = [
      '--json',
      '--no-config',
      '--no-messages',
      '--fixed-strings',
      options.caseSensitive ? '--case-sensitive' : '--ignore-case',
      '--hidden',
      '--glob=!.git',
      '--glob=!node_modules',
      '--glob=!target',
      '--sort=path',
      `--max-count=${String(options.maxPerFile)}`,
      `--max-filesize=${this.#maxFileSize}`,
      '--',
      query,
      '.',
    ];
    return new Promise((resolve, reject) => {
      const hits: TextSearchHit[] = [];
      let truncated = false;
      let rest = '';
      const take = (line: string): void => {
        if (truncated) return;
        const hit = parseRgLine(line);
        if (!hit) return;
        if (hits.length === options.maxLines) {
          truncated = true;
          child.kill();
          return;
        }
        hits.push(hit);
      };
      const child = execFile(
        this.#bin,
        args,
        {
          cwd: root,
          encoding: 'utf8',
          timeout: this.#timeoutMs,
          maxBuffer: MAX_OUTPUT,
          ...(options.signal && { signal: options.signal }),
        },
        (error) => {
          take(rest);
          rest = '';
          if (options.signal?.aborted) {
            const reason: unknown = options.signal.reason;
            reject(reason instanceof Error ? reason : new Error('Search cancelled'));
            return;
          }
          if (!error || truncated) {
            resolve({ hits, truncated });
            return;
          }
          if (error.code === 'ENOENT') {
            void stat(root).then(
              () => {
                reject(
                  new UnavailableError(
                    `Text search needs ripgrep, and ${this.#bin} is not installed on this machine`,
                  ),
                );
              },
              () => {
                reject(new NotFoundError('folder', root));
              },
            );
            return;
          }
          // 1: nothing matched; 2: some files could not be read. Killed: out of time or output.
          if (error.code === 1 || error.code === 2 || error.killed) {
            resolve({ hits, truncated: error.killed === true });
            return;
          }
          reject(new Error(`${this.#bin} failed: ${error.message}`, { cause: error }));
        },
      );
      child.stdout?.on('data', (chunk: string) => {
        const lines = (rest + chunk).split('\n');
        rest = lines.pop() ?? '';
        for (const line of lines) take(line);
      });
    });
  }
}

/** For processes that never search file text. */
export const NO_TEXT_SEARCH: TextSearch = {
  search: () => Promise.reject(new UnavailableError('Text search is not available here')),
};
