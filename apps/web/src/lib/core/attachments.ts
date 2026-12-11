import { fileName, noteFirstLine, selectionRange } from '@modelboard/shared';
import type { AgentId, BoardItem, ItemId, ItemKind } from '@modelboard/shared';
import type { AttachedItem } from './transcript.ts';

/** How a chip names a board item. */
export interface ItemLabel {
  readonly kind: ItemKind;
  /** A note's first line, an agent's title. */
  readonly title: string;
}

/** An attachment as a chip shows it. */
export interface AttachmentChip {
  readonly itemId: ItemId;
  /** Null when the item is gone and no snapshot named it. */
  readonly kind: ItemKind | null;
  readonly title: string;
  /** The item is on the board now, so the chip can focus it. */
  readonly onBoard: boolean;
}

const REMOVED_TITLE = 'Removed item';

export const itemLabel = (
  item: BoardItem,
  agentTitle: (id: AgentId) => string | null,
): ItemLabel => {
  switch (item.kind) {
    case 'note':
      return { kind: 'note', title: noteFirstLine(item.data.text) ?? 'Empty note' };
    case 'github':
      return { kind: 'github', title: item.data.repo };
    case 'agent':
      return { kind: 'agent', title: agentTitle(item.data.agentId) ?? 'Agent' };
    case 'file':
      return {
        kind: 'file',
        title: `${fileName(item.data.path) || 'Workspace folder'}${
          item.data.selection ? `:${selectionRange(item.data.selection)}` : ''
        }`,
      };
  }
};

/** A chip for an item in a draft: named as it is now. */
export const draftChip = (itemId: ItemId, current: ItemLabel | null): AttachmentChip => ({
  itemId,
  kind: current?.kind ?? null,
  title: current?.title ?? REMOVED_TITLE,
  onBoard: current !== null,
});

/** A chip for an item on a sent message: named as it was sent, if the snapshot is here. */
export const sentChip = (attached: AttachedItem, current: ItemLabel | null): AttachmentChip => ({
  itemId: attached.itemId,
  kind: attached.kind ?? current?.kind ?? null,
  title: attached.title ?? current?.title ?? REMOVED_TITLE,
  onBoard: current !== null,
});
