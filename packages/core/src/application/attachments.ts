import type { AttachmentSnapshot, ItemId, WorkspaceId } from '@modelboard/shared';
import type { FileSystem, GithubSource, Repositories, TranscriptReader } from '../domain/ports.ts';
import { kindHandler } from './board-kinds.ts';

/**
 * Board items attached to a message, read as they are now. Only items on the given workspace's
 * board are found; any other id snapshots as removed. Ids are read once each, in order.
 */
export const snapshotAttachments = async (
  {
    repos,
    transcripts,
    fs,
    github,
  }: {
    repos: Repositories;
    transcripts: TranscriptReader;
    fs: FileSystem;
    github: GithubSource;
  },
  workspaceId: WorkspaceId,
  itemIds: readonly ItemId[],
): Promise<AttachmentSnapshot[]> => {
  const unique = [...new Set(itemIds)];
  if (unique.length === 0) return [];
  const [workspace, items, agents] = await Promise.all([
    repos.workspaces.findById(workspaceId),
    repos.items.listByWorkspace(workspaceId),
    repos.agents.listByWorkspace(workspaceId),
  ]);
  const byId = new Map(items.map((item) => [item.id, item]));
  const view = { agents: new Map(agents.map((a) => [a.id, a])) };
  return Promise.all(
    unique.map(async (itemId): Promise<AttachmentSnapshot> => {
      const item = byId.get(itemId);
      if (!item) return { itemId, item: null };
      const handler = kindHandler(item.kind);
      return {
        itemId,
        item: {
          kind: item.kind,
          title: handler.title(item, view),
          content: await handler.attachmentText(item, {
            repos,
            transcripts,
            fs,
            github,
            workspacePath: workspace?.path ?? '/',
          }),
        },
      };
    }),
  );
};
