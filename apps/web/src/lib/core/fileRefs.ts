/** A file named in running text: a path relative to the workspace folder, and a 1-based line. */
export interface FileRef {
  path: string;
  line?: number;
}

/** Where a possible file reference sits in a text. */
export interface FileRefMatch {
  start: number;
  end: number;
  text: string;
}

/** Names without an extension that are files. */
const KNOWN_NAMES = new Set([
  'Makefile',
  'Dockerfile',
  'Containerfile',
  'justfile',
  'Gemfile',
  'Rakefile',
  'Procfile',
  'Jenkinsfile',
  'Vagrantfile',
  'Brewfile',
  'CODEOWNERS',
  'LICENSE',
]);

/** Dotfiles named without a folder. */
const KNOWN_DOTFILES = new Set([
  '.gitignore',
  '.gitattributes',
  '.env',
  '.npmrc',
  '.nvmrc',
  '.prettierrc',
  '.eslintrc',
  '.editorconfig',
  '.dockerignore',
]);

/** Extensions that make a bare name (no folder) a file, not a word with a dot in it. */
const BARE_EXTENSIONS = new Set(
  (
    'ts tsx js jsx mjs cjs json jsonc md mdx svelte vue rs py go java kt kts swift c h cc cpp hpp cs ' +
    'rb php sh bash zsh sql css scss html htm xml yaml yml toml ini cfg conf lock txt csv log ' +
    'png jpg jpeg gif svg webp pdf diff patch gradle proto lua ex exs dart'
  ).split(' '),
);

/** Product names that look like files. */
const NOT_FILES = new Set(
  [
    'node.js',
    'next.js',
    'vue.js',
    'nuxt.js',
    'react.js',
    'express.js',
    'three.js',
    'd3.js',
    'chart.js',
    'socket.io',
    'p5.js',
    'alpine.js',
    'ember.js',
    'backbone.js',
    'deno.js',
  ].map((s) => s.toLowerCase()),
);

const SEGMENT = /^[\p{L}\p{N}_@+~.-]+$/u;
const EXTENSION = /^[A-Za-z][A-Za-z0-9]{0,9}$/;
const LINE_SUFFIX = /^(.+?)(?::(\d{1,9})(?:-\d{1,9})?(?::\d{1,9})?)?$/;

const looksLikeUrl = (text: string): boolean =>
  /^http/i.test(text) || text.includes('://') || text.startsWith('//') || /^www\./i.test(text);

/** Whether the last segment names a file. `folder`: it sits in a folder. */
const isFileName = (name: string, folder: boolean): boolean => {
  if (KNOWN_NAMES.has(name)) return true;
  if (name.startsWith('.')) {
    return KNOWN_DOTFILES.has(name) || (folder && /^\.[A-Za-z][\w.-]*$/.test(name));
  }
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return false;
  const stem = name.slice(0, dot);
  const extension = name.slice(dot + 1);
  if (!EXTENSION.test(extension)) return false;
  // "e.g", "i.e": one letter, a dot, one letter.
  if (stem.length === 1 && extension.length === 1 && !folder) return false;
  if (folder) return true;
  return BARE_EXTENSIONS.has(extension.toLowerCase()) && !NOT_FILES.has(name.toLowerCase());
};

interface Shape {
  /** Segments of the path, `./` removed. */
  segments: string[];
  absolute: boolean;
  line?: number;
}

/** The path and line in `text` when it is shaped like a file reference, else null. */
const shapeOf = (text: string): Shape | null => {
  if (text === '' || /\s/.test(text) || looksLikeUrl(text)) return null;
  const match = LINE_SUFFIX.exec(text);
  if (!match?.[1]) return null;
  let path = match[1];
  const line = match[2] === undefined ? undefined : Number(match[2]);
  if (line === 0) return null;
  const absolute = path.startsWith('/');
  if (absolute) path = path.slice(1);
  while (path.startsWith('./')) path = path.slice(2);
  const segments = path.split('/');
  if (!segments.every((s) => s !== '' && s !== '.' && s !== '..' && SEGMENT.test(s))) return null;
  const name = segments[segments.length - 1] ?? '';
  if (!isFileName(name, segments.length > 1)) return null;
  return { segments, absolute, ...(line !== undefined && { line }) };
};

/**
 * The file `text` names, as a path relative to the workspace folder `root`: `src/a.ts`,
 * `src/a.ts:42`, `src/a.ts:42-60`, `./a.ts`, or an absolute path inside `root`. Needs an
 * extension or a known name such as `Makefile`, so prose like `e.g.`, `1.2.3` and `and/or`
 * is not a file; a name with no folder needs a common source or document extension.
 */
export const parseFileRef = (text: string, root: string | null = null): FileRef | null => {
  const shape = shapeOf(text);
  if (!shape) return null;
  let { segments } = shape;
  if (shape.absolute) {
    const base = root?.replace(/\/+$/, '');
    if (!base) return null;
    const prefix = base.split('/').filter(Boolean);
    if (segments.length <= prefix.length || !prefix.every((s, i) => segments[i] === s)) return null;
    segments = segments.slice(prefix.length);
  }
  return { path: segments.join('/'), ...(shape.line !== undefined && { line: shape.line }) };
};

/** Words of `text` shaped like file references, for linking after `parseFileRef` resolves them. */
export const findFileRefs = (text: string): FileRefMatch[] => {
  const found: FileRefMatch[] = [];
  for (const match of text.matchAll(/[^\s<>()[\]{}"'`,;|]+/g)) {
    const word = match[0].replace(/[.,:;!?]+$/, '');
    if (shapeOf(word)) {
      found.push({ start: match.index, end: match.index + word.length, text: word });
    }
  }
  return found;
};
