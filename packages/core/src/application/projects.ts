import { moveTab, newBoardId, untildify } from '@modelboard/shared';
import type {
  Agent,
  Board,
  BoardItem,
  CreateProjectInput,
  Timestamp,
  UpdateProjectPatch,
  Project,
  ProjectId,
} from '@modelboard/shared';
import { ConflictError, NotFoundError } from '../domain/errors.ts';
import type { Repositories } from '../domain/ports.ts';
import { closeProject, nextTabIndex, reopenProject } from '../domain/project.ts';
import type { CoreDeps } from './deps.ts';

/**
 * Opens the project at `realPath`, creating it and its board when the path is new. Runs
 * inside the caller's transaction.
 */
export const ensureOpenProject = async (
  repos: Repositories,
  id: ProjectId,
  realPath: string,
  now: Timestamp,
): Promise<{ project: Project; created: boolean }> => {
  const [byPath, maxTab] = await Promise.all([
    repos.projects.findByPath(realPath),
    repos.projects.maxTabIndex(),
  ]);
  if (byPath) {
    const project = reopenProject(byPath, maxTab, now);
    await repos.projects.update(project);
    return { project, created: false };
  }
  if (await repos.projects.findById(id)) {
    throw new ConflictError('project', id, 'id already used for another path');
  }
  const project: Project = {
    id,
    path: realPath,
    open: true,
    tabIndex: nextTabIndex(maxTab),
    createdAt: now,
    lastOpenedAt: now,
  };
  const board: Board = { id: newBoardId(), projectId: id, createdAt: now, updatedAt: now };
  await repos.projects.insert(project);
  await repos.boards.insert(board);
  return { project, created: true };
};

export const makeProjectUseCases = ({ repos, tx, clock, fs, events }: CoreDeps) => ({
  listProjects: (): Promise<Project[]> => repos.projects.list(),

  getProject: async (id: ProjectId): Promise<Project> => {
    const project = await repos.projects.findById(id);
    if (!project) throw new NotFoundError('project', id);
    return project;
  },

  /** Idempotent on the real path: an already known folder reopens its project. */
  openProject: async (
    input: CreateProjectInput,
  ): Promise<{ project: Project; created: boolean }> => {
    const realPath = await fs.realDir(untildify(input.path, fs.homeDir));
    const result = await tx.run((r) => ensureOpenProject(r, input.id, realPath, clock.now()));
    events.publish(result.project.id, {
      type: 'project.upserted',
      project: result.project,
    });
    return result;
  },

  updateProject: (id: ProjectId, patch: UpdateProjectPatch): Promise<Project> =>
    tx.run(async (r) => {
      const [existing, maxTab] = await Promise.all([
        r.projects.findById(id),
        r.projects.maxTabIndex(),
      ]);
      if (!existing) throw new NotFoundError('project', id);
      let project: Project;
      if (patch.open === true) {
        project = reopenProject(existing, maxTab, clock.now());
      } else if (patch.open === false) {
        project = closeProject(existing);
      } else {
        project = existing;
      }
      const writes: Project[] = [];
      if (patch.tabIndex !== undefined && project.open) {
        const others = (await r.projects.list()).filter((w) => w.id !== id);
        for (const tab of moveTab([...others, project], id, patch.tabIndex)) {
          if (tab.id === id) project = tab;
          else if (others.find((w) => w.id === tab.id)?.tabIndex !== tab.tabIndex) {
            writes.push(tab);
          }
        }
      }
      writes.push(project);
      // In id order, so concurrent moves lock rows in the same order and do not deadlock.
      writes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (const tab of writes) await r.projects.update(tab);
      return project;
    }),

  getBoardSnapshot: async (
    projectId: ProjectId,
  ): Promise<{ board: Board; items: BoardItem[]; agents: Agent[] }> => {
    const [board, items, agents] = await Promise.all([
      repos.boards.findByProject(projectId),
      repos.items.listByProject(projectId),
      repos.agents.listByProject(projectId),
    ]);
    if (!board) throw new NotFoundError('project', projectId);
    return { board, items, agents };
  },
});

export type ProjectUseCases = ReturnType<typeof makeProjectUseCases>;
