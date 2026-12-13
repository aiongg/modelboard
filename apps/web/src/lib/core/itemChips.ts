import { diffLabel, fileName, noteFirstLine, selectionRange } from '@modelboard/shared';
import type { AgentId, BoardItem, ItemId, ItemKind } from '@modelboard/shared';
import type { WrittenItem } from './boardWrites.ts';
import type { AttachedItem } from './transcript.ts';

/** How a chip names a board item. */
export interface ItemLabel {
  readonly kind: ItemKind;
  /** A note's first line, an agent's title. */
  readonly title: string;
}

/** A board item as a chip shows it: an attachment, an item an agent wrote, a note's agent. */
export interface ItemChip {
  readonly itemId: ItemId;
  /** Null when the item is gone and no snapshot named it. */
  readonly kind: ItemKind | null;
  readonly title: string;
  /** The item is on the board now, so the chip can open it. */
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
      return { kind: 'github', title: item.data.title ?? item.data.repo };
    case 'agent':
      return { kind: 'agent', title: agentTitle(item.data.agentId) ?? 'Agent' };
    case 'diff':
      return { kind: 'diff', title: `Diff ${diffLabel(item.data)}` };
    case 'file':
      return {
        kind: 'file',
        title: `${fileName(item.data.path) || 'Project folder'}${
          item.data.selection ? `:${selectionRange(item.data.selection)}` : ''
        }`,
      };
    case 'finding':
      return { kind: 'finding', title: item.data.claim };
    case 'image':
      return { kind: 'image', title: item.data.caption || fileName(item.data.path) };
    case 'mockup':
      return { kind: 'mockup', title: item.data.title };
    case 'test_result':
      return { kind: 'test_result', title: item.data.command };
    case 'handoff':
      return { kind: 'handoff', title: noteFirstLine(item.data.summary) ?? 'Handoff' };
    case 'link':
      return { kind: 'link', title: item.data.title };
    case 'pointer': {
      const target = item.data.target;
      const where =
        target.kind === 'file'
          ? `${fileName(target.path)}${target.range ? `:${selectionRange(target.range)}` : ''}`
          : 'a card';
      return { kind: 'pointer', title: noteFirstLine(item.data.note) ?? where };
    }
  }
};

/** A chip for an item in a draft: named as it is now. */
export const draftChip = (itemId: ItemId, current: ItemLabel | null): ItemChip => ({
  itemId,
  kind: current?.kind ?? null,
  title: current?.title ?? REMOVED_TITLE,
  onBoard: current !== null,
});

/** A chip for an item on a sent message: named as it was sent, if the snapshot is here. */
export const sentChip = (attached: AttachedItem, current: ItemLabel | null): ItemChip => ({
  itemId: attached.itemId,
  kind: attached.kind ?? current?.kind ?? null,
  title: attached.title ?? current?.title ?? REMOVED_TITLE,
  onBoard: current !== null,
});

/** A chip for an item an agent wrote: named as it is now, or as the agent last wrote it. */
export const writtenChip = (written: WrittenItem, current: ItemLabel | null): ItemChip => ({
  itemId: written.itemId,
  kind: current?.kind ?? written.kind ?? null,
  title: current?.title ?? written.title ?? REMOVED_TITLE,
  onBoard: current !== null,
});
