import type { Timestamp, Project } from '@modelboard/shared';

export const nextTabIndex = (maxTabIndex: number | null): number =>
  maxTabIndex === null ? 0 : maxTabIndex + 1;

/** Opens the project's tab (at the end unless it is already open) and bumps lastOpenedAt. */
export const reopenProject = (
  project: Project,
  maxTabIndex: number | null,
  now: Timestamp,
): Project => ({
  ...project,
  open: true,
  tabIndex: (project.open ? project.tabIndex : null) ?? nextTabIndex(maxTabIndex),
  lastOpenedAt: now,
});

export const closeProject = (project: Project): Project => ({
  ...project,
  open: false,
  tabIndex: null,
});
