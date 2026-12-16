import type { ProjectId } from '@modelboard/shared';

/** A row as the home list orders it. */
export interface HomeCandidate {
  /** Its board slot; null when not pinned. */
  readonly slot: number | null;
}

/** Pinned rows in board order. */
export const pinnedList = <R extends HomeCandidate>(rows: readonly R[]): R[] =>
  rows.filter((r) => r.slot !== null).sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));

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
