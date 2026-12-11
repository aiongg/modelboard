import { tildify, untildify, type DirEntry } from '@modelboard/shared';

/** A typed path split at its last `/`: the folder to list and the name being typed in it. */
export interface PathInput {
  /** Absolute folder path, or null when the input is not a usable path yet. */
  readonly dir: string | null;
  readonly partial: string;
}

/** `~/src/mod` → `{ dir: '/home/me/src', partial: 'mod' }`; `~` alone is the home folder. */
export const splitPathInput = (input: string, homeDir: string): PathInput => {
  const text = input.trim();
  if (text === '~') return { dir: homeDir, partial: '' };
  const slash = text.lastIndexOf('/');
  if (slash === -1) return { dir: null, partial: text };
  const dirText = text.slice(0, slash) || '/';
  const dir = untildify(dirText, homeDir);
  return { dir: dir.startsWith('/') ? dir : null, partial: text.slice(slash + 1) };
};

/** What the input shows for a folder: its `~` path with a trailing slash, ready for a name. */
export const folderInputText = (path: string, homeDir: string): string => {
  const shown = tildify(path, homeDir);
  return shown.endsWith('/') ? shown : `${shown}/`;
};

export interface Crumb {
  readonly label: string;
  readonly path: string;
}

/** `~`, `~/src`, `~/src/app` for `/home/me/src/app`. */
export const breadcrumbs = (path: string, homeDir: string): Crumb[] => {
  const shown = tildify(path, homeDir);
  const parts = shown.split('/');
  return parts
    .map((label, i) => ({
      label: label || '/',
      path: untildify(parts.slice(0, i + 1).join('/') || '/', homeDir),
    }))
    .filter((crumb, i) => i === 0 || crumb.label !== '/');
};

/** Entries whose name starts with `partial`, ignoring case. */
export const matchEntries = (entries: readonly DirEntry[], partial: string): DirEntry[] => {
  const prefix = partial.toLowerCase();
  return entries.filter((e) => e.name.toLowerCase().startsWith(prefix));
};
