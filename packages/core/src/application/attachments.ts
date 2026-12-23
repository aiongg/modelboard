import type { AttachmentSnapshot, BoardItem, ItemId, ProjectId } from '@modelboard/shared';
import type { ProjectIo, Repositories, TranscriptReader } from '../domain/ports.ts';
import { kindHandler } from './board-kinds.ts';
import type { AgentImage } from './files.ts';

export interface AttachmentsRead {
  /** What the transcript keeps and the model reads as text. */
  snapshots: AttachmentSnapshot[];
  /** Images the model also sees, by item; never stored. */
  images: ReadonlyMap<ItemId, AgentImage>;
}

/**
 * Board items attached to a message, read as they are now. Only items on the given project's
 * board are found; any other id snapshots as removed. Ids are read once each, in order. When an
 * image can't go to the model, its snapshot says why. `given`: the items themselves, where this
 * computer's database doesn't hold the board; their files are still read from the project here.
 */
export const readAttachments = async (
  {
    repos,
    transcripts,
    io,
  }: {
    repos: Repositories;
    transcripts: TranscriptReader;
    io: (projectId: ProjectId) => Promise<ProjectIo>;
  },
  projectId: ProjectId,
  itemIds: readonly ItemId[],
  given?: readonly BoardItem[],
): Promise<AttachmentsRead> => {
  const unique = [...new Set(itemIds)];
  const images = new Map<ItemId, AgentImage>();
  if (unique.length === 0) return { snapshots: [], images };
  const items = given ?? (await repos.items.listByProject(projectId, true));
  const byId = new Map(items.map((item) => [item.id, item]));
  // Read the folder only when an item is found: a gone project has none.
  const found = unique.some((id) => byId.has(id));
  const ports = found ? await io(projectId) : null;
  const ctx = ports && {
    repos,
    transcripts,
    fs: ports.fs,
    github: ports.github,
    git: ports.git,
    projectPath: ports.root,
  };
  const snapshots = await Promise.all(
    unique.map(async (itemId): Promise<AttachmentSnapshot> => {
      const item = byId.get(itemId);
      if (!item || !ctx) return { itemId, item: null };
      const handler = kindHandler(item.kind);
      const [text, image] = await Promise.all([
        handler.attachmentText(item, ctx),
        handler.attachmentImage?.(item, ctx) ?? null,
      ]);
      if (image && 'data' in image) images.set(itemId, image);
      const note = image && 'note' in image ? `\n${image.note}` : '';
      return {
        itemId,
        item: { kind: item.kind, title: handler.title(item), content: `${text}${note}` },
      };
    }),
  );
  return { snapshots, images };
};
