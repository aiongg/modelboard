import Paperclip from '@lucide/svelte/icons/paperclip';
import type { BoardItem, ItemId, ItemKind, TaskId } from '@modelboard/shared';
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
import { thumbnailUrl, type ThumbnailSource } from '../lib/core/thumbnails.ts';
import type { AttachedItem } from '../lib/core/transcript.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import { cardIcon } from '../railCards/registry.ts';

type Items = Pick<BoardStore, 'items'>;

const kindIcon = (kind: ItemKind | null): IconComponent =>
  kind === null ? Paperclip : cardIcon(kind);

const withIcon = (chip: ItemChip): ItemChipView => ({ ...chip, icon: kindIcon(chip.kind) });

/** Kind and title of an item on the board now, or null when it is not there. */
export const boardItemLabel = (board: Items, itemId: ItemId): ItemLabel | null => {
  const item = board.items.get(itemId);
  return item ? itemLabel(item) : null;
};

/** The chip with the picture of an image item on the board, if the item is one. */
const withImage = (chip: ItemChipView, item: BoardItem | undefined, source: ThumbnailSource) => {
  const image = thumbnailUrl(item, source);
  return image === undefined || image === '' ? chip : { ...chip, image };
};

export const draftChipView = (
  board: Items,
  itemId: ItemId,
  source: ThumbnailSource,
): ItemChipView =>
  withImage(
    withIcon(draftChip(itemId, boardItemLabel(board, itemId))),
    board.items.get(itemId),
    source,
  );

export const sentChipView = (
  board: Items,
  attached: AttachedItem,
  source: ThumbnailSource,
): ItemChipView =>
  withImage(
    withIcon(sentChip(attached, boardItemLabel(board, attached.itemId))),
    board.items.get(attached.itemId),
    source,
  );

/** Where the chips of a turn's resources find them as they are now. */
export interface WrittenLookup {
  readonly board: Items;
  /** A resource of a task whose resources are loaded here. */
  readonly card: (id: ItemId) => BoardItem | undefined;
  /** Where a write that named no task went: the session's own task; null in a chat. */
  readonly ownTask: TaskId | null;
  /** The URL that shows a project file: the picture of an image resource or image file. */
  readonly imageUrl: (path: string) => string;
}

/**
 * The chip for a resource a turn wrote, named as it is now; an image's chip carries its picture.
 * Null while its task's resources load and once it is gone, so no chip names a missing resource.
 */
export const writtenChipView = (look: WrittenLookup, written: WrittenItem): ItemChipView | null => {
  const card = look.card(written.itemId);
  if (card) {
    const chip = withIcon(writtenChip(written, itemLabel(card)));
    return withImage(chip, card, { rawUrl: look.imageUrl });
  }
  const onBoard = boardItemLabel(look.board, written.itemId);
  if (onBoard) return withIcon(writtenChip(written, onBoard));
  // Transcripts from before tasks name no task; their items left the board when deleted.
  const home = written.taskId ?? look.ownTask;
  return home === null ? withIcon(writtenChip(written, null)) : null;
};
