import type { BoardItem } from '../board-item.ts';
import type { Point } from '../geometry.ts';
import type { AgentId, ItemId } from '../ids.ts';
import { GRID_SIZE, snapUp, snapValue } from './grid.ts';

/** A row that would pass this width continues on a new line below, in the same family block. */
export const REFLOW_MAX_ROW_WIDTH = 2400;

const agentOf = (item: BoardItem): AgentId | null => {
  if (item.kind === 'agent') return item.data.agentId;
  if (item.kind === 'note') return item.data.source?.agentId ?? null;
  return null;
};

/**
 * Arranges windows by family: an agent, the agents it opened (by creation), then the notes made
 * by any of them, in rows. Unlinked windows are families of one. Family blocks go side by side
 * by earliest creation and wrap so the whole is about as wide for its height as `aspect` (width
 * over height). The top left of the result is the top left of the current bounding box, on the
 * grid. Sizes are unchanged; every position is on the grid and no windows overlap.
 */
export const reflowLayout = (
  items: readonly BoardItem[],
  parentOf: (agentId: AgentId) => AgentId | null,
  aspect: number,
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

  const blocks = families.map(({ roots, children, linked }) =>
    familyBlock([...roots, ...children, ...linked]),
  );
  const origin = {
    x: snapValue(Math.min(...items.map((i) => i.x))),
    y: snapValue(Math.min(...items.map((i) => i.y))),
  };
  for (const { block, at } of packBlocks(blocks, aspect)) {
    for (const { item, x, y } of block.items)
      result.set(item.id, { x: origin.x + at.x + x, y: origin.y + at.y + y });
  }
  return result;
};

interface Block {
  readonly items: readonly { readonly item: BoardItem; readonly x: number; readonly y: number }[];
  readonly width: number;
  readonly height: number;
}

/** A family's windows in rows from its top left, wrapping at `REFLOW_MAX_ROW_WIDTH`. */
const familyBlock = (members: readonly BoardItem[]): Block => {
  const items: Block['items'][number][] = [];
  let x = 0;
  let y = 0;
  let width = 0;
  let lineHeight = 0;
  for (const item of members) {
    if (x > 0 && x + item.width > REFLOW_MAX_ROW_WIDTH) {
      x = 0;
      y += snapUp(lineHeight + GRID_SIZE);
      lineHeight = 0;
    }
    items.push({ item, x, y });
    width = Math.max(width, x + item.width);
    x += snapUp(item.width + GRID_SIZE);
    lineHeight = Math.max(lineHeight, item.height);
  }
  return { items, width, height: y + lineHeight };
};

/** Blocks left to right in rows that wrap past `wrapWidth`, one cell apart. */
const shelve = (blocks: readonly Block[], wrapWidth: number) => {
  const placed: { block: Block; at: Point }[] = [];
  let x = 0;
  let y = 0;
  let shelfHeight = 0;
  let width = 0;
  for (const block of blocks) {
    if (x > 0 && x + block.width > wrapWidth) {
      x = 0;
      y += snapUp(shelfHeight + GRID_SIZE);
      shelfHeight = 0;
    }
    placed.push({ block, at: { x, y } });
    width = Math.max(width, x + block.width);
    x += snapUp(block.width + GRID_SIZE);
    shelfHeight = Math.max(shelfHeight, block.height);
  }
  return { placed, width, height: y + shelfHeight };
};

/**
 * Shelves the blocks at the wrap width whose overall shape comes closest to `aspect` (width over
 * height, e.g. the viewport's), so the result fills the screen instead of one tall column.
 */
const packBlocks = (blocks: readonly Block[], aspect: number) => {
  const area = blocks.reduce((sum, b) => sum + (b.width + GRID_SIZE) * (b.height + GRID_SIZE), 0);
  const ideal = Math.sqrt(area * aspect);
  const widest = Math.max(0, ...blocks.map((b) => b.width));
  let best: ReturnType<typeof shelve> | null = null;
  let bestScore = Infinity;
  for (let tenths = 5; tenths <= 20; tenths++) {
    const packed = shelve(blocks, Math.max(widest, (ideal * tenths) / 10));
    const score = Math.abs(Math.log(packed.width / Math.max(1, packed.height) / aspect));
    if (score < bestScore - 1e-9) {
      best = packed;
      bestScore = score;
    }
  }
  return best?.placed ?? [];
};
