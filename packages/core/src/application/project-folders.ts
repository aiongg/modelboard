import { applyFolderOp, liveFolderTree } from '@modelboard/shared';
import type { FolderOp, FolderTree } from '@modelboard/shared';
import type { BoardEventPublisher, Repositories, TransactionRunner } from '../domain/ports.ts';

export interface ProjectFolderDeps {
  repos: Repositories;
  tx: TransactionRunner;
  events: BoardEventPublisher;
}

/** The owner's project folders on this instance. Only the owner changes them. */
export const makeProjectFolderUseCases = ({ repos, tx, events }: ProjectFolderDeps) => ({
  getTree: async (): Promise<FolderTree> => liveFolderTree(await repos.projectFolders.load()),

  /**
   * Applies `op`. An op that cannot apply (a cycle, an unknown folder) or that changes nothing
   * succeeds and publishes nothing, so a replay never fails.
   */
  apply: async (op: FolderOp): Promise<FolderTree> => {
    const { tree, changed } = await tx.run(async (r) => {
      const current = await r.projectFolders.load();
      const next = applyFolderOp(current, op);
      if (next === current) return { tree: liveFolderTree(current), changed: false };
      await r.projectFolders.save(next);
      return { tree: liveFolderTree(next), changed: true };
    });
    if (changed) events.publishBoard({ type: 'project_folders.tree', tree });
    return tree;
  },
});

export type ProjectFolderUseCases = ReturnType<typeof makeProjectFolderUseCases>;
