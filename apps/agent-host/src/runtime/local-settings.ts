import { readFile } from 'node:fs/promises';
import { dirname, join, parse } from 'node:path';

/**
 * The project's local Claude Code settings for a session that leaves out their hooks. Without the
 * `local` setting source Claude Code reads neither `.claude/settings.local.json` nor
 * `CLAUDE.local.md`, so the session passes both on itself: the settings minus `hooks` as flag
 * settings, the instructions in its system prompt.
 */
export interface LocalSettings {
  /** `.claude/settings.local.json` without its hooks; null when there is nothing else in it. */
  settings: Record<string, unknown> | null;
  /** The `CLAUDE.local.md` files from the root down to `cwd`, each headed by its path. */
  instructions: string | null;
}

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
  const rest = Object.fromEntries(Object.entries(parsed).filter(([key]) => key !== 'hooks'));
  return Object.keys(rest).length > 0 ? rest : null;
};

/** `cwd` and the folders above it, outermost first, as Claude Code reads `CLAUDE.local.md`. */
const foldersDownTo = (cwd: string): string[] => {
  const folders: string[] = [];
  const { root } = parse(cwd);
  for (let dir = cwd; dir !== root; dir = dirname(dir)) folders.unshift(dir);
  return folders;
};

export const readLocalSettings = async (cwd: string): Promise<LocalSettings> => {
  const [settingsText, instructionFiles] = await Promise.all([
    readText(join(cwd, '.claude', 'settings.local.json')),
    Promise.all(
      foldersDownTo(cwd).map(async (dir) => {
        const path = join(dir, 'CLAUDE.local.md');
        const text = await readText(path);
        return text === null || text.trim() === '' ? null : { path, text };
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
    instructions: instructions.length > 0 ? instructions.join('\n\n') : null,
  };
};
