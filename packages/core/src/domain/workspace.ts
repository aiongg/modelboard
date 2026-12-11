import type { Timestamp, Workspace } from '@modelboard/shared';

export const nextTabIndex = (maxTabIndex: number | null): number =>
  maxTabIndex === null ? 0 : maxTabIndex + 1;

/** Opens the workspace's tab (at the end unless it is already open) and bumps lastOpenedAt. */
export const reopenWorkspace = (
  workspace: Workspace,
  maxTabIndex: number | null,
  now: Timestamp,
  tabIndex?: number,
): Workspace => ({
  ...workspace,
  open: true,
  tabIndex: tabIndex ?? (workspace.open ? workspace.tabIndex : null) ?? nextTabIndex(maxTabIndex),
  lastOpenedAt: now,
});

export const closeWorkspace = (workspace: Workspace): Workspace => ({
  ...workspace,
  open: false,
  tabIndex: null,
});
