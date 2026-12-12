import { moveTab, newBoardId, untildify } from '@modelboard/shared';
import type {
  Agent,
  Board,
  BoardItem,
  CreateWorkspaceInput,
  Timestamp,
  UpdateWorkspacePatch,
  Workspace,
  WorkspaceId,
} from '@modelboard/shared';
import { ConflictError, NotFoundError } from '../domain/errors.ts';
import type { Repositories } from '../domain/ports.ts';
import { closeWorkspace, nextTabIndex, reopenWorkspace } from '../domain/workspace.ts';
import type { CoreDeps } from './deps.ts';

/**
 * Opens the workspace at `realPath`, creating it and its board when the path is new. Runs
 * inside the caller's transaction.
 */
export const ensureOpenWorkspace = async (
  repos: Repositories,
  id: WorkspaceId,
  realPath: string,
  now: Timestamp,
): Promise<{ workspace: Workspace; created: boolean }> => {
  const [byPath, maxTab] = await Promise.all([
    repos.workspaces.findByPath(realPath),
    repos.workspaces.maxTabIndex(),
  ]);
  if (byPath) {
    const workspace = reopenWorkspace(byPath, maxTab, now);
    await repos.workspaces.update(workspace);
    return { workspace, created: false };
  }
  if (await repos.workspaces.findById(id)) {
    throw new ConflictError('workspace', id, 'id already used for another path');
  }
  const workspace: Workspace = {
    id,
    path: realPath,
    open: true,
    tabIndex: nextTabIndex(maxTab),
    createdAt: now,
    lastOpenedAt: now,
  };
  const board: Board = { id: newBoardId(), workspaceId: id, createdAt: now, updatedAt: now };
  await repos.workspaces.insert(workspace);
  await repos.boards.insert(board);
  return { workspace, created: true };
};

export const makeWorkspaceUseCases = ({ repos, tx, clock, fs, events }: CoreDeps) => ({
  listWorkspaces: (): Promise<Workspace[]> => repos.workspaces.list(),

  getWorkspace: async (id: WorkspaceId): Promise<Workspace> => {
    const workspace = await repos.workspaces.findById(id);
    if (!workspace) throw new NotFoundError('workspace', id);
    return workspace;
  },

  /** Idempotent on the real path: an already known folder reopens its workspace. */
  openWorkspace: async (
    input: CreateWorkspaceInput,
  ): Promise<{ workspace: Workspace; created: boolean }> => {
    const realPath = await fs.realDir(untildify(input.path, fs.homeDir));
    const result = await tx.run((r) => ensureOpenWorkspace(r, input.id, realPath, clock.now()));
    events.publish(result.workspace.id, {
      type: 'workspace.upserted',
      workspace: result.workspace,
    });
    return result;
  },

  updateWorkspace: (id: WorkspaceId, patch: UpdateWorkspacePatch): Promise<Workspace> =>
    tx.run(async (r) => {
      const [existing, maxTab] = await Promise.all([
        r.workspaces.findById(id),
        r.workspaces.maxTabIndex(),
      ]);
      if (!existing) throw new NotFoundError('workspace', id);
      let workspace: Workspace;
      if (patch.open === true) {
        workspace = reopenWorkspace(existing, maxTab, clock.now());
      } else if (patch.open === false) {
        workspace = closeWorkspace(existing);
      } else {
        workspace = existing;
      }
      const writes: Workspace[] = [];
      if (patch.tabIndex !== undefined && workspace.open) {
        const others = (await r.workspaces.list()).filter((w) => w.id !== id);
        for (const tab of moveTab([...others, workspace], id, patch.tabIndex)) {
          if (tab.id === id) workspace = tab;
          else if (others.find((w) => w.id === tab.id)?.tabIndex !== tab.tabIndex) {
            writes.push(tab);
          }
        }
      }
      writes.push(workspace);
      // In id order, so concurrent moves lock rows in the same order and do not deadlock.
      writes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (const tab of writes) await r.workspaces.update(tab);
      return workspace;
    }),

  getBoardSnapshot: async (
    workspaceId: WorkspaceId,
  ): Promise<{ board: Board; items: BoardItem[]; agents: Agent[] }> => {
    const [board, items, agents] = await Promise.all([
      repos.boards.findByWorkspace(workspaceId),
      repos.items.listByWorkspace(workspaceId),
      repos.agents.listByWorkspace(workspaceId),
    ]);
    if (!board) throw new NotFoundError('workspace', workspaceId);
    return { board, items, agents };
  },
});

export type WorkspaceUseCases = ReturnType<typeof makeWorkspaceUseCases>;
