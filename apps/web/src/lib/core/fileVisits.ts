/** A file or diff a file viewer showed, for its back and forward. */
export interface FileVisit {
  readonly path: string;
  readonly line: number | null;
  /** The path's diff showed instead of the file. */
  readonly diff: boolean;
}

export interface FileVisits {
  readonly list: readonly FileVisit[];
  /** The index of the visit shown; -1 before the first. */
  readonly at: number;
}

export const NO_VISITS: FileVisits = { list: [], at: -1 };

/** The same file, or the same diff; the line may differ. */
export const sameView = (a: FileVisit, b: FileVisit): boolean =>
  a.path === b.path && a.diff === b.diff;

/**
 * Records what the viewer shows. The view already current takes the new line; another one drops
 * the visits ahead of the current one and goes last.
 */
export const recordVisit = (visits: FileVisits, visit: FileVisit): FileVisits => {
  const current = visits.list[visits.at];
  if (current && sameView(current, visit)) {
    return { list: visits.list.with(visits.at, visit), at: visits.at };
  }
  const list = [...visits.list.slice(0, visits.at + 1), visit];
  return { list, at: list.length - 1 };
};

export const canStep = (visits: FileVisits, by: -1 | 1): boolean =>
  visits.list[visits.at + by] !== undefined;

/** The visit `by` away, and the visits with it current; null past either end. */
export const stepVisit = (
  visits: FileVisits,
  by: -1 | 1,
): { readonly visits: FileVisits; readonly target: FileVisit } | null => {
  const target = visits.list[visits.at + by];
  return target ? { visits: { list: visits.list, at: visits.at + by }, target } : null;
};
