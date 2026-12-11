/** A path that matches a query, with the indices of the matched characters. */
export interface FuzzyMatch {
  path: string;
  score: number;
  /** Ascending indices into `path`. */
  indices: number[];
}

const SEGMENT_START_BONUS = 8;
const WORD_START_BONUS = 5;
const CONSECUTIVE_BONUS = 5;
const BASENAME_BONUS = 4;
const GAP_PENALTY = 0.15;
const BASENAME_PREFIX_BONUS = 12;
const BASENAME_EXACT_BONUS = 20;
const LENGTH_PENALTY = 0.01;

const isWordBreak = (ch: string): boolean => ch === '-' || ch === '_' || ch === '.' || ch === ' ';
const isUpper = (ch: string): boolean => ch !== ch.toLowerCase();

/**
 * Matches `query` as a subsequence of `path`, ignoring case. The score rewards consecutive
 * runs, matches at the start of a path segment or word, and matches in the file's name.
 * Null when the query is not a subsequence.
 */
export const fuzzyMatch = (query: string, path: string): FuzzyMatch | null => {
  const q = query.replace(/\s+/g, '').toLowerCase();
  const lower = path.toLowerCase();
  const n = path.length;
  const m = q.length;
  if (m === 0) return { path, score: 0, indices: [] };
  if (m > n) return null;
  // Cheap subsequence test before the alignment.
  let at = 0;
  for (const ch of q) {
    at = lower.indexOf(ch, at) + 1;
    if (at === 0) return null;
  }

  const nameStart = path.lastIndexOf('/') + 1;
  const charBonus = (j: number): number => {
    let bonus = j >= nameStart ? BASENAME_BONUS : 0;
    const prev = j === 0 ? '/' : (path[j - 1] ?? '/');
    if (prev === '/') bonus += SEGMENT_START_BONUS;
    else if (isWordBreak(prev) || (isUpper(path[j] ?? '') && !isUpper(prev))) {
      bonus += WORD_START_BONUS;
    }
    return 1 + bonus;
  };

  // best[i][j]: best score with q[i] matched at path[j]; from[i][j]: where q[i-1] matched.
  const NONE = Number.NEGATIVE_INFINITY;
  const best: number[][] = [];
  const from: number[][] = [];
  for (let i = 0; i < m; i++) {
    const row = new Array<number>(n).fill(NONE);
    const back = new Array<number>(n).fill(-1);
    const prevRow = best[i - 1];
    // Best earlier match for q[i-1] at k <= j-2, less the gap penalty up to j-1.
    let run = NONE;
    let runAt = -1;
    for (let j = 0; j < n; j++) {
      if (prevRow && j >= 2) {
        run -= GAP_PENALTY;
        const candidate = prevRow[j - 2] ?? NONE;
        if (candidate >= run) {
          run = candidate;
          runAt = j - 2;
        }
      }
      if (lower[j] !== q[i]) continue;
      if (i === 0) {
        row[j] = charBonus(j) - GAP_PENALTY * Math.min(j, 8);
        continue;
      }
      let score = run;
      let origin = runAt;
      const adjacent = prevRow && j >= 1 ? (prevRow[j - 1] ?? NONE) : NONE;
      if (adjacent !== NONE && adjacent + CONSECUTIVE_BONUS >= score) {
        score = adjacent + CONSECUTIVE_BONUS;
        origin = j - 1;
      }
      if (score === NONE) continue;
      row[j] = score + charBonus(j);
      back[j] = origin;
    }
    best.push(row);
    from.push(back);
  }

  const last = best[m - 1] ?? [];
  let end = -1;
  let score = NONE;
  for (let j = 0; j < n; j++) {
    if ((last[j] ?? NONE) > score) {
      score = last[j] ?? NONE;
      end = j;
    }
  }
  if (end < 0) return null;
  const indices: number[] = [];
  for (let i = m - 1, j = end; i >= 0; i--) {
    indices.unshift(j);
    j = from[i]?.[j] ?? -1;
  }

  const name = lower.slice(nameStart);
  if (name === q) score += BASENAME_EXACT_BONUS;
  else if (name.startsWith(q)) score += BASENAME_PREFIX_BONUS;
  score -= n * LENGTH_PENALTY;
  return { path, score, indices };
};

/**
 * The best `limit` matches of `query` among `paths`, best first. An empty query returns the
 * first `limit` paths unmarked.
 */
export const rankPaths = (query: string, paths: readonly string[], limit: number): FuzzyMatch[] => {
  if (query.trim() === '')
    return paths.slice(0, limit).map((path) => ({ path, score: 0, indices: [] }));
  const matches: FuzzyMatch[] = [];
  for (const path of paths) {
    const match = fuzzyMatch(query, path);
    if (match) matches.push(match);
  }
  return matches
    .sort(
      (a, b) => b.score - a.score || a.path.length - b.path.length || (a.path < b.path ? -1 : 1),
    )
    .slice(0, limit);
};

/** `path` cut into runs, each marked when its characters were matched. */
export const highlightRuns = (
  path: string,
  indices: readonly number[],
): { text: string; hit: boolean }[] => {
  const hits = new Set(indices);
  const runs: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < path.length; i++) {
    const hit = hits.has(i);
    const last = runs[runs.length - 1];
    if (last?.hit === hit) last.text += path[i] ?? '';
    else runs.push({ text: path[i] ?? '', hit });
  }
  return runs;
};
