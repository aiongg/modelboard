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
export const sortProjectRows = <R extends { label: string; folders: readonly Folder[] }>(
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

const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** Why a project cannot be deleted now, or null when it can. */
export const deleteBlock = (openTasks: number, runningChats: number): string | null => {
  const reasons = [
    ...(openTasks > 0 ? [count(openTasks, 'open task')] : []),
    ...(runningChats > 0 ? [count(runningChats, 'running chat')] : []),
  ];
  return reasons.length > 0 ? reasons.join(', ') : null;
};
