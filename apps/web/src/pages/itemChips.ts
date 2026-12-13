import Paperclip from '@lucide/svelte/icons/paperclip';
import { isCanvasKind, type AgentId, type ItemId, type ItemKind } from '@modelboard/shared';
import { BOARD_ITEM_KINDS } from '../boardItems/registry.ts';
import type { IconComponent, ItemChipView } from '../components/types.ts';
import type { WrittenItem } from '../lib/core/boardWrites.ts';
import {
  draftChip,
  itemLabel,
  sentChip,
  writtenChip,
  type ItemChip,
  type ItemLabel,
} from '../lib/core/itemChips.ts';
import type { AttachedItem } from '../lib/core/transcript.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';

type Items = Pick<BoardStore, 'items'>;
type Titles = Pick<AgentsStore, 'get'>;

const kindIcon = (kind: ItemKind | null): IconComponent =>
  (kind !== null && isCanvasKind(kind) ? BOARD_ITEM_KINDS[kind].tool?.icon : null) ?? Paperclip;

const withIcon = (chip: ItemChip): ItemChipView => ({ ...chip, icon: kindIcon(chip.kind) });

/** Kind and title of an item on the board now, or null when it is not there. */
export const boardItemLabel = (board: Items, agents: Titles, itemId: ItemId): ItemLabel | null => {
  const item = board.items.get(itemId);
  return item ? itemLabel(item, (id) => agents.get(id)?.title ?? null) : null;
};

export const draftChipView = (board: Items, agents: Titles, itemId: ItemId): ItemChipView =>
  withIcon(draftChip(itemId, boardItemLabel(board, agents, itemId)));

export const sentChipView = (board: Items, agents: Titles, attached: AttachedItem): ItemChipView =>
  withIcon(sentChip(attached, boardItemLabel(board, agents, attached.itemId)));

export const writtenChipView = (board: Items, agents: Titles, written: WrittenItem): ItemChipView =>
  withIcon(writtenChip(written, boardItemLabel(board, agents, written.itemId)));

/** A chip for the agent's window, e.g. on a note it wrote; null when it has no window here. */
export const agentChipView = (
  board: Items,
  agents: Titles,
  agentId: AgentId,
): ItemChipView | null => {
  for (const item of board.items.values()) {
    if (item.kind === 'agent' && item.data.agentId === agentId) {
      return withIcon(draftChip(item.id, boardItemLabel(board, agents, item.id)));
    }
  }
  return null;
};
