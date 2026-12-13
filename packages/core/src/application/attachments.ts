import type { AttachmentSnapshot, ItemId, ProjectId } from '@modelboard/shared';
import type {
  FileSystem,
  GithubSource,
  GitSource,
  Repositories,
  TranscriptReader,
} from '../domain/ports.ts';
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
 * image can't go to the model, its snapshot says why.
 */
export const readAttachments = async (
  {
    repos,
    transcripts,
    fs,
    github,
    git,
  }: {
    repos: Repositories;
    transcripts: TranscriptReader;
    fs: FileSystem;
    github: GithubSource;
    git: GitSource;
  },
  projectId: ProjectId,
  itemIds: readonly ItemId[],
): Promise<AttachmentsRead> => {
  const unique = [...new Set(itemIds)];
  const images = new Map<ItemId, AgentImage>();
  if (unique.length === 0) return { snapshots: [], images };
  const [project, items, agents] = await Promise.all([
    repos.projects.findById(projectId),
    repos.items.listByProject(projectId, true),
    repos.agents.listByProject(projectId),
  ]);
  const byId = new Map(items.map((item) => [item.id, item]));
  const view = { agents: new Map(agents.map((a) => [a.id, a])) };
  const ctx = { repos, transcripts, fs, github, git, projectPath: project?.path ?? '/' };
  const snapshots = await Promise.all(
    unique.map(async (itemId): Promise<AttachmentSnapshot> => {
      const item = byId.get(itemId);
      if (!item) return { itemId, item: null };
      const handler = kindHandler(item.kind);
      const [text, image] = await Promise.all([
        handler.attachmentText(item, ctx),
        handler.attachmentImage?.(item, ctx) ?? null,
      ]);
      if (image && 'data' in image) images.set(itemId, image);
      const note = image && 'note' in image ? `\n${image.note}` : '';
      return {
        itemId,
        item: { kind: item.kind, title: handler.title(item, view), content: `${text}${note}` },
      };
    }),
  );
  return { snapshots, images };
};
