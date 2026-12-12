/* eslint-disable @typescript-eslint/no-non-null-assertion -- the port keeps Python's `or` (empty strings fall through) and indexes regex groups and arrays it has just checked */
// String and JSON helpers with the exact semantics of the Python str type: the indexer stores
// lengths, cut positions and JSON text that existing index files already contain, so they must not
// depend on JavaScript's UTF-16 units or its narrower whitespace set. Erasable TypeScript only.

/** Characters Python's str.isspace() accepts; JavaScript's \s differs (U+FEFF in, U+001C-001F and U+0085 out). */
export const PY_SPACE =
  '\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const LEAD = new RegExp(`^[${PY_SPACE}]+`);
const TRAIL = new RegExp(`[${PY_SPACE}]+$`);
const SPACES = new RegExp(`[${PY_SPACE}]+`);

export const pyStrip = (s: string): string => s.replace(LEAD, '').replace(TRAIL, '');
export const pyLstrip = (s: string): string => s.replace(LEAD, '');
export const pyRstrip = (s: string): string => s.replace(TRAIL, '');
/** str.split() without arguments. */
export const pySplit = (s: string): string[] =>
  pyStrip(s)
    .split(SPACES)
    .filter((x) => x !== '');
/** " ".join(s.split()) */
export const collapseSpace = (s: string): string => pySplit(s).join(' ');

/** Word characters of Python's Unicode \w. */
export const WORD = '\\p{L}\\p{N}_';
/** Python's \b: JavaScript's is ASCII-only. */
export const BOUNDARY = `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`;

const PAIR = /[\ud800-\udbff][\udc00-\udfff]/g;
const hasPair = (s: string): boolean => {
  PAIR.lastIndex = 0;
  return PAIR.test(s);
};

/** len(s) in code points. */
export const cpLen = (s: string): number => {
  if (!hasPair(s)) return s.length;
  PAIR.lastIndex = 0;
  return s.length - (s.match(PAIR)?.length ?? 0);
};

/** The UTF-16 index where code point number n starts. */
const unitIndex = (s: string, n: number): number => {
  if (!hasPair(s)) return Math.min(n, s.length);
  let i = 0;
  for (let k = 0; k < n && i < s.length; k++) {
    const c = s.charCodeAt(i);
    i +=
      c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00
        ? 2
        : 1;
  }
  return i;
};

/** s[a:b] by code points (a, b >= 0; b may be omitted). */
export const cpSlice = (s: string, a: number, b?: number): string => {
  const from = unitIndex(s, a);
  return b === undefined ? s.slice(from) : s.slice(from, unitIndex(s, b));
};

/** s.rfind(sep) in code points, -1 when absent. */
export const cpRfind = (s: string, sep: string): number => {
  const i = s.lastIndexOf(sep);
  return i < 0 ? -1 : cpLen(s.slice(0, i));
};

/** Python truthiness of a decoded JSON value. */
export const truthy = (v: unknown): boolean => {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
};

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const ESCAPES: Record<string, string> = {
  '"': '\\"',
  '\\': '\\\\',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\b': '\\b',
  '\f': '\\f',
};

const dumpString = (s: string): string =>
  `"${s.replace(/["\\]|[^ -~]/g, (c) => ESCAPES[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`;

/** json.dumps(value, sort_keys=sorted): default separators, ensure_ascii. Maps keep their order unless sorted. */
export const pyJsonDumps = (value: unknown, sortKeys = false): string => {
  if (value === null || value === undefined) return 'null';
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return dumpString(value);
  if (Array.isArray(value)) return `[${value.map((x) => pyJsonDumps(x, sortKeys)).join(', ')}]`;
  const entries: [string, unknown][] =
    value instanceof Map ? ([...value.entries()] as [string, unknown][]) : Object.entries(value);
  if (sortKeys) entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${dumpString(k)}: ${pyJsonDumps(v, sortKeys)}`).join(', ')}}`;
};

/** fnmatch.fnmatchcase(name, pattern). */
export const fnmatchCase = (name: string, pat: string): boolean => {
  let re = '';
  const n = pat.length;
  let i = 0;
  while (i < n) {
    const c = pat[i++]!;
    if (c === '*') re += '[\\s\\S]*';
    else if (c === '?') re += '[\\s\\S]';
    else if (c === '[') {
      let j = i;
      if (j < n && pat[j] === '!') j++;
      if (j < n && pat[j] === ']') j++;
      while (j < n && pat[j] !== ']') j++;
      if (j >= n) re += '\\[';
      else {
        // As Python's fnmatch.translate: backslashes and set operators are escaped, a leading ! negates.
        let stuff = pat
          .slice(i, j)
          .replace(/\\/g, '\\\\')
          .replace(/[[&~|]/g, '\\$&');
        i = j + 1;
        if (stuff.startsWith('!')) stuff = `^${stuff.slice(1)}`;
        else if (stuff.startsWith('^')) stuff = `\\${stuff}`;
        re += `[${stuff}]`;
      }
    } else re += c.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
  }
  return new RegExp(`^${re}$`).test(name);
};
