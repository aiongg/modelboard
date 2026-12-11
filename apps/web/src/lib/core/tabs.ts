import { tildify, type Workspace, type WorkspaceId } from '@modelboard/shared';

/** Open workspaces in tab order. */
export const openTabs = (workspaces: Iterable<Workspace>): Workspace[] =>
  [...workspaces]
    .filter((w) => w.open)
    .sort(
      (a, b) =>
        (a.tabIndex ?? Number.MAX_SAFE_INTEGER) - (b.tabIndex ?? Number.MAX_SAFE_INTEGER) ||
        a.lastOpenedAt.localeCompare(b.lastOpenedAt),
    );

/** Every workspace, most recently opened first. */
export const byRecent = (workspaces: Iterable<Workspace>): Workspace[] =>
  [...workspaces].sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt));

/**
 * Items whose path (in `~` form when `homeDir` is given) contains every space-separated word of
 * `query`, ignoring case. An empty query keeps them all.
 */
export const filterByPath = <W extends Pick<Workspace, 'path'>>(
  workspaces: readonly W[],
  query: string,
  homeDir = '',
): W[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...workspaces];
  return workspaces.filter((w) => {
    const path = (homeDir ? tildify(w.path, homeDir) : w.path).toLowerCase();
    return words.every((word) => path.includes(word));
  });
};

/** The tab to show after closing `closing`: the one to its right, else to its left. */
export const tabAfterClose = (
  tabs: readonly Pick<Workspace, 'id'>[],
  closing: WorkspaceId,
): WorkspaceId | null => {
  const index = tabs.findIndex((t) => t.id === closing);
  if (index === -1) return null;
  return tabs[index + 1]?.id ?? tabs[index - 1]?.id ?? null;
};

export const nextTabIndex = (tabs: readonly Pick<Workspace, 'tabIndex'>[]): number =>
  tabs.reduce((max, t) => Math.max(max, (t.tabIndex ?? -1) + 1), 0);

/** Last path segment, e.g. `modelboard` for `/home/me/modelboard`. */
export const baseName = (path: string): string => path.split('/').filter(Boolean).at(-1) ?? '/';
