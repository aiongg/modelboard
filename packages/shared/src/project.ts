import { z } from 'zod';
import { ProjectId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

export const PATH_MAX = 4096;
export const AbsolutePath = z.string().min(1).max(PATH_MAX).startsWith('/');

/** A folder on the box with exactly one board. Projects persist; `open` only controls the tab. */
export const Project = z.object({
  id: ProjectId,
  /** Absolute real path (symlinks resolved); the project's identity. */
  path: AbsolutePath,
  open: z.boolean(),
  /** Tab position among open projects; null when closed. */
  tabIndex: z.number().int().min(0).nullable(),
  createdAt: Timestamp,
  lastOpenedAt: Timestamp,
});
export type Project = z.infer<typeof Project>;

/** Open projects in tab order. */
export const openTabs = (projects: Iterable<Project>): Project[] =>
  [...projects]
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
export const moveTab = (projects: Iterable<Project>, id: ProjectId, index: number): Project[] => {
  const tabs = openTabs(projects);
  const moved = tabs.find((w) => w.id === id);
  if (!moved) return [];
  const order = tabs.filter((w) => w !== moved);
  order.splice(index, 0, moved);
  return order.map((w, tabIndex) => ({ ...w, tabIndex }));
};
