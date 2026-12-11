import { clipMatchLine } from '@modelboard/shared';

/** A line of the open file holding the query; `ranges` index into the clipped `text`. */
export interface LineMatch {
  /** 1-based. */
  line: number;
  text: string;
  ranges: [number, number][];
}

/**
 * Finds `query` as typed (not a pattern), like the server's text search. Null for an empty
 * query. Ignoring case keeps offsets in the original text, which lower-casing would not.
 */
export const queryPattern = (query: string, caseSensitive: boolean): RegExp | null =>
  query === ''
    ? null
    : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi');

/** The first `limit` lines of `text` holding `query`, each clipped for a result row. */
export const findLineMatches = (
  text: string,
  query: string,
  caseSensitive: boolean,
  limit: number,
): LineMatch[] => {
  const pattern = queryPattern(query, caseSensitive);
  if (!pattern) return [];
  const found: LineMatch[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length && found.length < limit; i++) {
    const line = (lines[i] ?? '').replace(/\r$/, '');
    const ranges: [number, number][] = [];
    pattern.lastIndex = 0;
    for (let m = pattern.exec(line); m; m = pattern.exec(line)) {
      ranges.push([m.index, m.index + m[0].length]);
    }
    if (ranges.length > 0) found.push({ line: i + 1, ...clipMatchLine(line, ranges) });
  }
  return found;
};

/** `text` cut into runs, each marked when it lies in one of the sorted `ranges`. */
export const rangeRuns = (
  text: string,
  ranges: readonly (readonly [number, number])[],
): { text: string; hit: boolean }[] => {
  const runs: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [from, to] of ranges) {
    if (from < at) continue;
    if (from > at) runs.push({ text: text.slice(at, from), hit: false });
    runs.push({ text: text.slice(from, to), hit: true });
    at = to;
  }
  if (at < text.length) runs.push({ text: text.slice(at), hit: false });
  return runs;
};
