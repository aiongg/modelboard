import { z } from 'zod';
import { WorkspaceId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

export const PATH_MAX = 4096;
export const AbsolutePath = z.string().min(1).max(PATH_MAX).startsWith('/');

/** A folder on the box with exactly one board. Workspaces persist; `open` only controls the tab. */
export const Workspace = z.object({
  id: WorkspaceId,
  /** Absolute real path (symlinks resolved); the workspace's identity. */
  path: AbsolutePath,
  open: z.boolean(),
  /** Tab position among open workspaces; null when closed. */
  tabIndex: z.number().int().min(0).nullable(),
  createdAt: Timestamp,
  lastOpenedAt: Timestamp,
});
export type Workspace = z.infer<typeof Workspace>;

/** Open workspaces in tab order. */
export const openTabs = (workspaces: Iterable<Workspace>): Workspace[] =>
  [...workspaces]
    .filter((w) => w.open)
    .sort(
      (a, b) =>
        (a.tabIndex ?? Number.MAX_SAFE_INTEGER) - (b.tabIndex ?? Number.MAX_SAFE_INTEGER) ||
        a.lastOpenedAt.localeCompare(b.lastOpenedAt),
    );

/**
 * The open tabs, renumbered from 0, with `id` moved to position `index` (clamped to the ends).
 * Empty when `id` has no open tab.
 */
export const moveTab = (
  workspaces: Iterable<Workspace>,
  id: WorkspaceId,
  index: number,
): Workspace[] => {
  const tabs = openTabs(workspaces);
  const moved = tabs.find((w) => w.id === id);
  if (!moved) return [];
  const order = tabs.filter((w) => w !== moved);
  order.splice(index, 0, moved);
  return order.map((w, tabIndex) => ({ ...w, tabIndex }));
};
