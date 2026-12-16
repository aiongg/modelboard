import type { ProjectId } from '@modelboard/shared';

/** A row as the home list orders it. */
export interface HomeCandidate {
  /** ISO time of the last activity. */
  readonly activityAt: string;
  /** Its board slot; null when not pinned. */
  readonly slot: number | null;
}

/**
 * Pinned rows in board order, then the rest by latest activity. `inFilter` narrows only the rest:
 * pinned rows show whatever the project filter is.
 */
export const homeList = <R extends HomeCandidate>(
  rows: readonly R[],
  inFilter: (row: R) => boolean = () => true,
): { pinned: R[]; rest: R[] } => ({
  pinned: rows.filter((r) => r.slot !== null).sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0)),
  rest: rows
    .filter((r) => r.slot === null && inFilter(r))
    .sort((a, b) => b.activityAt.localeCompare(a.activityAt)),
});

/** Rows with no activity for this long fold under "Older". */
export const RECENT_MS = 24 * 60 * 60 * 1000;

/** Splits rows into those active within the last day and the older ones, keeping their order. */
export const splitOlder = <R extends { readonly activityAt: string }>(
  rows: readonly R[],
  now: number,
): { recent: R[]; older: R[] } => {
  const isOlder = (r: R) => now - Date.parse(r.activityAt) >= RECENT_MS;
  return { recent: rows.filter((r) => !isOlder(r)), older: rows.filter(isOlder) };
};

/** A project as the project filter lists it. */
export interface ProjectChoice {
  readonly id: ProjectId;
  readonly key: string;
  readonly name: string;
  readonly lastOpenedAt: string;
}

/**
 * The project filter's list, alphabetical by name (case-insensitive); with a query, only the projects whose
 * name or key holds each of its words.
 */
export const projectChoices = <P extends ProjectChoice>(
  projects: readonly P[],
  query: string,
): P[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return projects
    .filter((p) => {
      const text = `${p.key} ${p.name}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
};
