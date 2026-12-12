import { WorkspaceFilePath } from './fs.ts';

/** The last segment of a workspace path; `''` for the workspace folder. */
export const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** The folder holding `path`; `''` for top-level entries and the workspace folder itself. */
export const parentPath = (path: string): string => {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
};

/** `child` inside the folder `dir`. */
export const joinPath = (dir: string, child: string): string =>
  dir === '' ? child : `${dir}/${child}`;

/**
 * A path as someone typed it (`./src/x.ts`, `src/`, or absolute inside `root`) in canonical
 * workspace form, or null when it points outside the workspace folder.
 */
export const normalizeFilePath = (raw: string, root: string): string | null => {
  let path = raw.trim();
  if (path.startsWith('/')) {
    const base = root.endsWith('/') ? root.slice(0, -1) : root;
    if (path === base) return '';
    if (!path.startsWith(`${base}/`)) return null;
    path = path.slice(base.length + 1);
  }
  const segments = path.split('/').filter((s) => s !== '' && s !== '.');
  const normalized = segments.join('/');
  return WorkspaceFilePath.safeParse(normalized).success ? normalized : null;
};

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
};

/** Languages the file viewer highlights. */
export const FILE_LANGUAGES = [
  'typescript',
  'tsx',
  'javascript',
  'jsx',
  'svelte',
  'rust',
  'python',
  'json',
  'markdown',
  'toml',
  'yaml',
  'css',
  'html',
  'shell',
  'sql',
  'kotlin',
  'java',
  'swift',
  'dockerfile',
] as const;
export type FileLanguage = (typeof FILE_LANGUAGES)[number];

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, FileLanguage>> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  svelte: 'svelte',
  rs: 'rust',
  py: 'python',
  pyi: 'python',
  json: 'json',
  jsonc: 'json',
  webmanifest: 'json',
  md: 'markdown',
  markdown: 'markdown',
  toml: 'toml',
  yaml: 'yaml',
  yml: 'yaml',
  css: 'css',
  scss: 'css',
  html: 'html',
  htm: 'html',
  vue: 'html',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  sql: 'sql',
  kt: 'kotlin',
  kts: 'kotlin',
  java: 'java',
  swift: 'swift',
};

const LANGUAGE_BY_NAME: Readonly<Record<string, FileLanguage>> = {
  Dockerfile: 'dockerfile',
  Containerfile: 'dockerfile',
  'Cargo.lock': 'toml',
  'uv.lock': 'toml',
  'poetry.lock': 'toml',
  'flake.lock': 'json',
  '.bashrc': 'shell',
  '.zshrc': 'shell',
  '.profile': 'shell',
  '.envrc': 'shell',
};

/** The language to highlight a file in, by its name; null when unknown. */
export const fileLanguage = (path: string): FileLanguage | null => {
  const name = fileName(path);
  return LANGUAGE_BY_NAME[name] ?? LANGUAGE_BY_EXTENSION[extensionOf(name)] ?? null;
};

const MEDIA_TYPES: Readonly<Record<string, { kind: 'image' | 'pdf'; type: string }>> = {
  png: { kind: 'image', type: 'image/png' },
  jpg: { kind: 'image', type: 'image/jpeg' },
  jpeg: { kind: 'image', type: 'image/jpeg' },
  gif: { kind: 'image', type: 'image/gif' },
  webp: { kind: 'image', type: 'image/webp' },
  avif: { kind: 'image', type: 'image/avif' },
  bmp: { kind: 'image', type: 'image/bmp' },
  ico: { kind: 'image', type: 'image/x-icon' },
  svg: { kind: 'image', type: 'image/svg+xml' },
  pdf: { kind: 'pdf', type: 'application/pdf' },
};

/** Images and PDFs, which the viewer shows from their raw bytes; null for other files. */
export const fileMedia = (path: string): { kind: 'image' | 'pdf'; type: string } | null =>
  MEDIA_TYPES[extensionOf(fileName(path))] ?? null;

/** Longest line text a text-search result carries. */
export const MATCH_LINE_MAX = 240;
/** Characters kept before the first match when a long line is clipped. */
const MATCH_LEAD = 40;

/**
 * A matched line for a result row: leading indentation dropped, and a line longer than `max`
 * cut to a window around its first match, with `…` where text was cut. `ranges` (`[start, end)`,
 * sorted) move with the text; parts outside the window are dropped.
 */
export const clipMatchLine = (
  text: string,
  ranges: readonly (readonly [number, number])[],
  max = MATCH_LINE_MAX,
): { text: string; ranges: [number, number][] } => {
  const first = ranges[0]?.[0] ?? 0;
  const indent = text.length - text.trimStart().length;
  let start = Math.min(indent, first);
  if (text.length - start > max)
    start = Math.max(start, Math.min(first - MATCH_LEAD, text.length - max));
  const end = Math.min(text.length, start + max);
  const head = start > 0 && start > indent ? '…' : '';
  const tail = end < text.length ? '…' : '';
  const shift = head.length - start;
  const limit = end - start + head.length;
  const moved: [number, number][] = [];
  for (const [from, to] of ranges) {
    const a = Math.max(from + shift, head.length);
    const b = Math.min(to + shift, limit);
    if (a < b) moved.push([a, b]);
  }
  return { text: head + text.slice(start, end) + tail, ranges: moved };
};
