import type { AgentId, BoardItem, ItemId, Point } from '@modelboard/shared';

/** A row that would pass this width continues on a new line below, in the same family block. */
export const TIDY_MAX_ROW_WIDTH = 2400;

const snapUp = (value: number, grid: number): number => Math.ceil(value / grid) * grid;

const agentOf = (item: BoardItem): AgentId | null => {
  if (item.kind === 'agent') return item.data.agentId;
  if (item.kind === 'note') return item.data.source?.agentId ?? null;
  return null;
};

/**
 * Arranges windows in one row per family: an agent, the agents it opened (by creation), then the
 * notes made by any of them. Unlinked windows are families of one. Families stack by earliest
 * creation. The top left of the result is the top left of the current bounding box, on the grid.
 * Sizes are unchanged; every position is on the grid and no windows overlap.
 */
export const tidyLayout = (
  items: readonly BoardItem[],
  parentOf: (agentId: AgentId) => AgentId | null,
  grid: number,
): Map<ItemId, Point> => {
  const result = new Map<ItemId, Point>();
  if (items.length === 0) return result;

  const byCreation = (a: BoardItem, b: BoardItem): number =>
    a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1;
  const sorted = [...items].sort(byCreation);

  const windowed = new Set<AgentId>();
  for (const item of sorted) if (item.kind === 'agent') windowed.add(item.data.agentId);

  /** The topmost ancestor that has a window; null when `agentId` has none. */
  const rootOf = (agentId: AgentId): AgentId | null => {
    if (!windowed.has(agentId)) return null;
    let current = agentId;
    const seen = new Set<AgentId>();
    for (;;) {
      seen.add(current);
      const parent = parentOf(current);
      if (parent === null || !windowed.has(parent) || seen.has(parent)) return current;
      current = parent;
    }
  };

  interface Family {
    readonly roots: BoardItem[];
    readonly children: BoardItem[];
    readonly linked: BoardItem[];
  }
  const families: Family[] = [];
  const byRoot = new Map<AgentId, Family>();
  const family = (root: AgentId): Family => {
    let found = byRoot.get(root);
    if (!found) {
      found = { roots: [], children: [], linked: [] };
      byRoot.set(root, found);
      families.push(found);
    }
    return found;
  };

  for (const item of sorted) {
    const agentId = agentOf(item);
    const root = agentId === null ? null : rootOf(agentId);
    if (root === null) {
      families.push({ roots: [item], children: [], linked: [] });
    } else if (item.kind === 'agent') {
      (item.data.agentId === root ? family(root).roots : family(root).children).push(item);
    } else {
      family(root).linked.push(item);
    }
  }
  // `sorted` is by creation, so each family's earliest item came first and families are in order.

  const origin = {
    x: Math.round(Math.min(...items.map((i) => i.x)) / grid) * grid,
    y: Math.round(Math.min(...items.map((i) => i.y)) / grid) * grid,
  };

  let y = origin.y;
  for (const { roots, children, linked } of families) {
    let x = origin.x;
    let lineHeight = 0;
    for (const item of [...roots, ...children, ...linked]) {
      if (x > origin.x && x + item.width > origin.x + TIDY_MAX_ROW_WIDTH) {
        x = origin.x;
        y += snapUp(lineHeight + grid, grid);
        lineHeight = 0;
      }
      result.set(item.id, { x, y });
      x += snapUp(item.width + grid, grid);
      lineHeight = Math.max(lineHeight, item.height);
    }
    y += snapUp(lineHeight + grid, grid);
  }
  return result;
};

/** The smallest rectangle holding every item, once moved to its tidy position. */
export const arrangedBounds = (
  items: readonly BoardItem[],
  positions: ReadonlyMap<ItemId, Point>,
): { x: number; y: number; width: number; height: number } | null => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of items) {
    const p = positions.get(item.id) ?? item;
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + item.width);
    maxY = Math.max(maxY, p.y + item.height);
  }
  return minX === Infinity ? null : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
};
