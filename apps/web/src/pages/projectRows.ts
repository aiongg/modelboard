const byText = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

interface Folder {
  readonly path: string;
  /** Null for this computer's folders, which come first. */
  readonly machineName: string | null;
}

/**
 * Settings → Projects in alphabetical order of their labels, case-insensitive; the folders of a
 * combined project by machine, then path.
 */
export const sortProjectRows = <
  F extends Folder,
  R extends { label: string; folders: readonly F[] },
>(
  rows: readonly R[],
): R[] =>
  rows
    .map((row) => ({
      ...row,
      folders: [...row.folders].sort(
        (a, b) =>
          (a.machineName === null ? 0 : 1) - (b.machineName === null ? 0 : 1) ||
          byText(a.machineName ?? '', b.machineName ?? '') ||
          byText(a.path, b.path),
      ),
    }))
    .sort((a, b) => byText(a.label, b.label));
