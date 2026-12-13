import {
  defaultItemSize,
  newAgentId,
  newItemId,
  newProjectId,
  ORIGIN_ANCHOR,
  placeInRowRightOf,
  untildify,
} from '@modelboard/shared';
import type {
  Agent,
  AgentId,
  BoardItem,
  Effort,
  ModelId,
  Project,
  ProjectEvent,
  ProjectId,
} from '@modelboard/shared';
import { buildAgent } from '../domain/agent.ts';
import { buildAgentItem, nextZ } from '../domain/board-item.ts';
import { InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type { CoreDeps } from './deps.ts';
import { ensureOpenProject } from './projects.ts';

export const SPAWN_MAX = 8;

export interface SpawnAgentSpec {
  title: string;
  /** Absolute or `~` path; defaults to the parent's project. */
  projectPath?: string | undefined;
  model?: ModelId | undefined;
  effort?: Effort | undefined;
}

export interface SpawnedAgent {
  agent: Agent;
  item: BoardItem;
}

/**
 * Creates agents opened by another agent, with their windows. Windows on the parent's board go
 * in a row right of the parent's window; a spec with another folder opens (or creates) that
 * project. Model, effort and account default to the parent's. Results follow the specs'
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
        s.projectPath === undefined
          ? Promise.resolve(undefined)
          : fs.realDir(untildify(s.projectPath, fs.homeDir)),
      ),
    );

    const { spawned, published } = await tx.run(async (r) => {
      const toPublish: { projectId: ProjectId; event: ProjectEvent }[] = [];
      const now = clock.now();
      const parentProject = await r.projects.findById(parent.projectId);
      if (!parentProject) throw new NotFoundError('project', parent.projectId);

      // Group specs by target project so each board is laid out once.
      const groups = new Map<ProjectId, number[]>();
      const touched = new Map<ProjectId, Project>();
      for (const [index, realPath] of realPaths.entries()) {
        let projectId = parentProject.id;
        if (realPath !== undefined && realPath !== parentProject.path) {
          const { project } = await ensureOpenProject(r, newProjectId(), realPath, now);
          projectId = project.id;
          touched.set(project.id, project);
        }
        groups.set(projectId, [...(groups.get(projectId) ?? []), index]);
      }

      for (const [projectId, project] of touched) {
        toPublish.push({ projectId, event: { type: 'project.upserted', project } });
      }
      const settings = await r.settings.get();
      const results: SpawnedAgent[] = [];
      for (const [projectId, indexes] of groups) {
        const [board, items] = await Promise.all([
          r.boards.findByProject(projectId),
          r.items.listByProject(projectId),
        ]);
        if (!board) throw new NotFoundError('project', projectId);
        const parentWindow = items.find((i) => i.kind === 'agent' && i.data.agentId === parent.id);
        const size = defaultItemSize('agent', settings.windowSize);
        const rects = placeInRowRightOf(
          parentWindow ?? ORIGIN_ANCHOR,
          indexes.map(() => size),
          items,
        );
        let z = nextZ(items.reduce<number | null>((max, i) => Math.max(max ?? i.z, i.z), null));
        for (const [n, index] of indexes.entries()) {
          const spec = specs[index];
          const rect = rects[n];
          if (!spec || !rect) continue;
          const agent = buildAgent(
            {
              id: newAgentId(),
              projectId,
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
            { projectId, event: { type: 'agent.upserted', agent } },
            { projectId, event: { type: 'board.item_upserted', item } },
          );
        }
      }
      return { spawned: results, published: toPublish };
    });
    for (const { projectId, event } of published) events.publish(projectId, event);
    return spawned;
  };

export type SpawnAgents = ReturnType<typeof makeSpawnAgents>;
