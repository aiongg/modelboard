import type { DiffFile, DiffStatus } from '@modelboard/shared';

/** The letter a changed file shows: its status, or `?` when git does not track it yet. */
export type ChangeLetter = DiffStatus | '?';

export const changeLetter = (file: Pick<DiffFile, 'status' | 'untracked'>): ChangeLetter =>
  file.untracked === true ? '?' : file.status;

export interface ChangeMarks {
  /** Changed files that exist in the working tree, by path. */
  files: ReadonlyMap<string, ChangeLetter>;
  /** Folders holding at least one of those files, at any depth. */
  folders: ReadonlySet<string>;
}

export const NO_MARKS: ChangeMarks = { files: new Map(), folders: new Set() };

/** What the tree marks for a list of changes. Deleted files are no tree entries, so they leave no mark. */
export const changeMarks = (changes: readonly DiffFile[]): ChangeMarks => {
  const files = new Map<string, ChangeLetter>();
  const folders = new Set<string>();
  for (const file of changes) {
    if (file.status === 'D') continue;
    files.set(file.path, changeLetter(file));
    const segments = file.path.split('/');
    for (let i = 1; i < segments.length; i++) folders.add(segments.slice(0, i).join('/'));
  }
  return { files, folders };
};

export const CHANGE_NAMES: Readonly<Record<ChangeLetter, string>> = {
  A: 'Added',
  M: 'Modified',
  D: 'Deleted',
  R: 'Renamed',
  '?': 'Untracked',
};
