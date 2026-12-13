import {
  moveTab,
  openTabs,
  tildify,
  type MachineId,
  type Project,
  type ProjectId,
} from '@modelboard/shared';

export { openTabs } from '@modelboard/shared';

/**
 * Open tabs: this instance's first, then each machine's in `machines` order, each group in its
 * own tab order (every instance numbers its own tabs). Projects of machines not listed are
 * left out.
 */
export const machineTabs = (
  projects: Iterable<Project>,
  machineOf: (id: ProjectId) => MachineId | null,
  machines: readonly MachineId[],
): Project[] => {
  const tabs = openTabs(projects);
  return [null, ...machines].flatMap((machine) => tabs.filter((w) => machineOf(w.id) === machine));
};

/**
 * Moves tab `id` to position `index` of `tabs` (from `machineTabs`), kept inside its machine's
 * group. Returns the group's renumbered tabs and the index within the group, which is what its
 * machine stores.
 */
export const moveMachineTab = (
  tabs: readonly Project[],
  id: ProjectId,
  index: number,
  machineOf: (id: ProjectId) => MachineId | null,
): { moved: Project[]; groupIndex: number } => {
  const machine = machineOf(id);
  const start = tabs.findIndex((w) => machineOf(w.id) === machine);
  const group = tabs.filter((w) => machineOf(w.id) === machine);
  const groupIndex = Math.min(Math.max(index - start, 0), group.length - 1);
  return { moved: moveTab(group, id, groupIndex), groupIndex };
};

/** Every project, most recently opened first. */
export const byRecent = (projects: Iterable<Project>): Project[] =>
  [...projects].sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt));

/**
 * Items whose path (in `~` form when `homeDir` is given) contains every space-separated word of
 * `query`, ignoring case. An empty query keeps them all.
 */
export const filterByPath = <W extends Pick<Project, 'path'>>(
  projects: readonly W[],
  query: string,
  homeDir = '',
): W[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...projects];
  return projects.filter((w) => {
    const path = (homeDir ? tildify(w.path, homeDir) : w.path).toLowerCase();
    return words.every((word) => path.includes(word));
  });
};

/** The tab to show after closing `closing`: the one to its right, else to its left. */
export const tabAfterClose = (
  tabs: readonly Pick<Project, 'id'>[],
  closing: ProjectId,
): ProjectId | null => {
  const index = tabs.findIndex((t) => t.id === closing);
  if (index === -1) return null;
  return tabs[index + 1]?.id ?? tabs[index - 1]?.id ?? null;
};

export const nextTabIndex = (tabs: readonly Pick<Project, 'tabIndex'>[]): number =>
  tabs.reduce((max, t) => Math.max(max, (t.tabIndex ?? -1) + 1), 0);

/** Last path segment, e.g. `modelboard` for `/home/me/modelboard`. */
export const baseName = (path: string): string => path.split('/').filter(Boolean).at(-1) ?? '/';

/** A tab's horizontal extent when the drag began. */
export interface TabSlot {
  readonly left: number;
  readonly right: number;
}

/**
 * Where the tab at `from`, dragged `dx` pixels, would land: it passes a neighbour once its
 * leading edge crosses that neighbour's middle.
 */
export const dropIndex = (slots: readonly TabSlot[], from: number, dx: number): number => {
  const dragged = slots[from];
  if (!dragged) return from;
  const edge = (dx > 0 ? dragged.right : dragged.left) + dx;
  const passed = slots.filter((slot, i) => {
    const middle = (slot.left + slot.right) / 2;
    return dx > 0 ? i > from && edge > middle : i < from && edge < middle;
  }).length;
  return dx > 0 ? from + passed : from - passed;
};
