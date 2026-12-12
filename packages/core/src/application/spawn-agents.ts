import { newAgentId, newItemId, newWorkspaceId, untildify } from '@modelboard/shared';
import type {
  Agent,
  AgentId,
  BoardItem,
  Effort,
  ModelId,
  Workspace,
  WorkspaceEvent,
  WorkspaceId,
} from '@modelboard/shared';
import { buildAgent } from '../domain/agent.ts';
import { buildAgentItem, nextZ } from '../domain/board-item.ts';
import { planItemPlacement } from '../domain/placement.ts';
import { InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type { CoreDeps } from './deps.ts';
import { ensureOpenWorkspace } from './workspaces.ts';

export const SPAWN_MAX = 8;

export interface SpawnAgentSpec {
  title: string;
  /** Absolute or `~` path; defaults to the parent's workspace. */
  workspacePath?: string | undefined;
  model?: ModelId | undefined;
  effort?: Effort | undefined;
}

export interface SpawnedAgent {
  agent: Agent;
  item: BoardItem;
}

/**
 * Creates agents opened by another agent, with their windows. Windows on the parent's board go
 * in slots split off the parent's window (the parent's window shrinks); a spec with another folder opens (or creates) that
 * workspace. Model, effort and account default to the parent's. Results follow the specs'
 * order. Starting the agents is the caller's job.
 */
export const makeSpawnAgents =
  ({ repos, tx, clock, events, fs }: CoreDeps) =>
  async (parentAgentId: AgentId, specs: readonly SpawnAgentSpec[]): Promise<SpawnedAgent[]> => {
    if (specs.length < 1 || specs.length > SPAWN_MAX) {
      throw new InvalidInputError(`Open between 1 and ${SPAWN_MAX} agents at a time`);
    }
    const parent = await repos.agents.findById(parentAgentId);
    if (!parent) throw new NotFoundError('agent', parentAgentId);
    const realPaths = await Promise.all(
      specs.map((s) =>
        s.workspacePath === undefined
          ? Promise.resolve(undefined)
          : fs.realDir(untildify(s.workspacePath, fs.homeDir)),
      ),
    );

    const { spawned, published } = await tx.run(async (r) => {
      const toPublish: { workspaceId: WorkspaceId; event: WorkspaceEvent }[] = [];
      const now = clock.now();
      const parentWorkspace = await r.workspaces.findById(parent.workspaceId);
      if (!parentWorkspace) throw new NotFoundError('workspace', parent.workspaceId);

      // Group specs by target workspace so each board is laid out once.
      const groups = new Map<WorkspaceId, number[]>();
      const touched = new Map<WorkspaceId, Workspace>();
      for (const [index, realPath] of realPaths.entries()) {
        let workspaceId = parentWorkspace.id;
        if (realPath !== undefined && realPath !== parentWorkspace.path) {
          const { workspace } = await ensureOpenWorkspace(r, newWorkspaceId(), realPath, now);
          workspaceId = workspace.id;
          touched.set(workspace.id, workspace);
        }
        groups.set(workspaceId, [...(groups.get(workspaceId) ?? []), index]);
      }

      for (const [workspaceId, workspace] of touched) {
        toPublish.push({ workspaceId, event: { type: 'workspace.upserted', workspace } });
      }
      const results: SpawnedAgent[] = [];
      for (const [workspaceId, indexes] of groups) {
        const [board, items] = await Promise.all([
          r.boards.findByWorkspace(workspaceId),
          r.items.listByWorkspace(workspaceId),
        ]);
        if (!board) throw new NotFoundError('workspace', workspaceId);
        const parentWindow = items.find((i) => i.kind === 'agent' && i.data.agentId === parent.id);
        const { rects, resized } = planItemPlacement(items, parentWindow, indexes.length, now);
        for (const item of resized) {
          await r.items.update(item);
          toPublish.push({ workspaceId, event: { type: 'board.item_upserted', item } });
        }
        let z = nextZ(items.reduce<number | null>((max, i) => Math.max(max ?? i.z, i.z), null));
        for (const [n, index] of indexes.entries()) {
          const spec = specs[index];
          const rect = rects[n];
          if (!spec || !rect) continue;
          const agent = buildAgent(
            {
              id: newAgentId(),
              workspaceId,
              title: spec.title,
              model: spec.model ?? parent.model,
              effort: spec.effort ?? parent.effort,
              account: parent.account,
              parentAgentId: parent.id,
            },
            now,
          );
          const item = buildAgentItem(board.id, newItemId(), agent.id, rect, z++, now);
          await r.agents.insert(agent);
          await r.items.insert(item);
          results[index] = { agent, item };
          toPublish.push(
            { workspaceId, event: { type: 'agent.upserted', agent } },
            { workspaceId, event: { type: 'board.item_upserted', item } },
          );
        }
      }
      return { spawned: results, published: toPublish };
    });
    for (const { workspaceId, event } of published) events.publish(workspaceId, event);
    return spawned;
  };

export type SpawnAgents = ReturnType<typeof makeSpawnAgents>;
