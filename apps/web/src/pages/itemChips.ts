import FileCode from '@lucide/svelte/icons/file-code';
import FileDiff from '@lucide/svelte/icons/file-diff';
import Paperclip from '@lucide/svelte/icons/paperclip';
import StickyNote from '@lucide/svelte/icons/sticky-note';
import type { ItemId, ItemKind } from '@modelboard/shared';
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
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';

type Items = Pick<BoardStore, 'items'>;

const KIND_ICONS: Partial<Record<ItemKind, IconComponent>> = {
  note: StickyNote,
  file: FileCode,
  diff: FileDiff,
};

const kindIcon = (kind: ItemKind | null): IconComponent =>
  (kind === null ? undefined : KIND_ICONS[kind]) ?? Paperclip;

const withIcon = (chip: ItemChip): ItemChipView => ({ ...chip, icon: kindIcon(chip.kind) });

/** Kind and title of an item on the board now, or null when it is not there. */
export const boardItemLabel = (board: Items, itemId: ItemId): ItemLabel | null => {
  const item = board.items.get(itemId);
  return item ? itemLabel(item) : null;
};

export const draftChipView = (board: Items, itemId: ItemId): ItemChipView =>
  withIcon(draftChip(itemId, boardItemLabel(board, itemId)));

export const sentChipView = (board: Items, attached: AttachedItem): ItemChipView =>
  withIcon(sentChip(attached, boardItemLabel(board, attached.itemId)));

export const writtenChipView = (board: Items, written: WrittenItem): ItemChipView =>
  withIcon(writtenChip(written, boardItemLabel(board, written.itemId)));
