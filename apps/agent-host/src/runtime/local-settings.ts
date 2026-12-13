import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, parse, resolve } from 'node:path';

/**
 * The project's local Claude Code settings for a session that leaves out their hooks. Without the
 * `local` setting source Claude Code reads neither `.claude/settings.local.json` nor
 * `CLAUDE.local.md`, so the session passes both on itself: the settings minus `hooks` as flag
 * settings, the instructions in its system prompt.
 */
export interface LocalSettings {
  /** `.claude/settings.local.json` without its hooks; null when there is nothing else in it. */
  settings: Record<string, unknown> | null;
  /**
   * The `CLAUDE.local.md` files from the root down to `cwd`, each headed by its path, with their
   * `@path` import lines expanded (one level).
   */
  instructions: string | null;
}

/** Settings that run hooks: their own, and plugins, which bring theirs. */
const HOOK_KEYS: ReadonlySet<string> = new Set([
  'hooks',
  'enabledPlugins',
  'extraKnownMarketplaces',
]);
/** What the instructions add to the system prompt at most. */
export const INSTRUCTIONS_MAX = 40_000;
const IMPORT_MAX = 20_000;
const IMPORTS_MAX = 20;
const IMPORT_LINE = /^@(\S+)\s*$/;

const readText = async (path: string): Promise<string | null> => {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
};

/** The settings file's content without hooks; null when missing, unparsable or left empty. */
export const settingsWithoutHooks = (text: string | null): Record<string, unknown> | null => {
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const rest = Object.fromEntries(Object.entries(parsed).filter(([key]) => !HOOK_KEYS.has(key)));
  return Object.keys(rest).length > 0 ? rest : null;
};

/** `cwd` and the folders above it, outermost first, as Claude Code reads `CLAUDE.local.md`. */
const foldersDownTo = (cwd: string): string[] => {
  const folders: string[] = [];
  const { root } = parse(cwd);
  for (let dir = cwd; dir !== root; dir = dirname(dir)) folders.unshift(dir);
  return folders;
};

/**
 * Replaces each line that is only `@path` (relative to the file, or `~/…`) with that file's
 * text, as Claude Code imports it. One level: imports inside imported files stay as they are.
 */
export const expandImports = async (text: string, fromDir: string): Promise<string> => {
  let imports = 0;
  const lines = await Promise.all(
    text.split('\n').map(async (line) => {
      const target = IMPORT_LINE.exec(line.trim())?.[1];
      if (target === undefined || imports >= IMPORTS_MAX) return line;
      imports++;
      const path = target.startsWith('~/')
        ? join(homedir(), target.slice(2))
        : resolve(fromDir, target);
      const imported = await readText(path);
      if (imported === null) return line;
      return imported.length > IMPORT_MAX
        ? `${imported.slice(0, IMPORT_MAX)}\n[${path} cut off here]`
        : imported;
    }),
  );
  return lines.join('\n');
};

/** `text` cut to `max` characters, saying so when it was cut. */
const capped = (text: string, max: number): string =>
  text.length <= max
    ? text
    : `${text.slice(0, max)}\n\n[The local instructions were cut off here: they are longer than ${String(max)} characters.]`;

export const readLocalSettings = async (folder: string): Promise<LocalSettings> => {
  const cwd = resolve(folder);
  const [settingsText, instructionFiles] = await Promise.all([
    readText(join(cwd, '.claude', 'settings.local.json')),
    Promise.all(
      foldersDownTo(cwd).map(async (dir) => {
        const path = join(dir, 'CLAUDE.local.md');
        const text = await readText(path);
        if (text === null || text.trim() === '') return null;
        return { path, text: await expandImports(text, dir) };
      }),
    ),
  ]);
  const instructions = instructionFiles
    .flatMap((file) => (file ? [file] : []))
    .map(
      ({ path, text }) =>
        `Contents of ${path} (the user's private project instructions, not checked in):\n\n${text.trim()}`,
    );
  return {
    settings: settingsWithoutHooks(settingsText),
    instructions:
      instructions.length > 0 ? capped(instructions.join('\n\n'), INSTRUCTIONS_MAX) : null,
  };
};
