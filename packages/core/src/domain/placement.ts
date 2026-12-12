import { cellOf, planPlacement } from '@modelboard/shared';
import type { BoardItem, ItemId, Rect, Timestamp } from '@modelboard/shared';
import { applyItemPatch } from './board-item.ts';

export interface ItemPlacement {
  /** One rect per new window, in order. */
  rects: Rect[];
  /** Existing items whose slot was split, already shrunk; the caller saves and publishes them. */
  resized: BoardItem[];
}

const rectOf = (i: BoardItem): Rect => ({ x: i.x, y: i.y, width: i.width, height: i.height });

/** Places `count` new windows in the screens layout, beside `anchor` when there is one. */
export const planItemPlacement = (
  items: readonly BoardItem[],
  anchor: BoardItem | undefined,
  count: number,
  now: Timestamp,
): ItemPlacement => {
  const anchorRect = anchor ? rectOf(anchor) : null;
  const plan = planPlacement<ItemId>({
    anchor: anchorRect,
    windows: items.map((i) => ({ id: i.id, rect: rectOf(i), z: i.z })),
    preferredCell: anchorRect ? cellOf(anchorRect) : { col: 0, row: 0 },
    count,
  });
  const resized = items.flatMap((i) => {
    const rect = plan.resized.get(i.id);
    return rect ? [applyItemPatch(i, rect, now)] : [];
  });
  return { rects: plan.rects, resized };
};
