import {
  deriveProjectKey,
  moveTab,
  newBoardId,
  normalizeRemote,
  pickProjectColor,
  untildify,
} from '@modelboard/shared';
import type {
  Agent,
  Board,
  BoardItem,
  CreateProjectInput,
  MachineId,
  Timestamp,
  UpdateProjectPatch,
  Project,
  ProjectId,
} from '@modelboard/shared';
import { ConflictError, NotFoundError } from '../domain/errors.ts';
import type { Repositories } from '../domain/ports.ts';
import { closeProject, nextTabIndex, reopenProject } from '../domain/project.ts';
import type { CoreDeps } from './deps.ts';
import { joinNumberings } from './numbering.ts';

/**
 * Gives a free key and a colour to projects written without them (by the api of a release
 * before tasks, still running while this one starts). Runs inside the caller's transaction;
 * returns the projects it changed.
 */
export const assignMissingKeys = async (repos: Repositories): Promise<Project[]> => {
  const missing = await repos.projects.listMissingKeys();
  if (missing.length === 0) return [];
  const all = await repos.projects.list();
  const fixing = new Set<string>(missing.map((m) => m.id));
  const keys = all.filter((p) => !fixing.has(p.id)).map((p) => p.key);
  const colors = all.filter((p) => !fixing.has(p.id)).map((p) => p.color);
  const changed: Project[] = [];
  for (const project of all.filter((p) => fixing.has(p.id))) {
    const fixed = {
      ...project,
      key: deriveProjectKey(project.path, keys),
      color: pickProjectColor(colors),
    };
    keys.push(fixed.key);
    colors.push(fixed.color);
    await repos.projects.update(fixed);
    changed.push(fixed);
  }
  return changed;
};

/**
 * Opens the project at `realPath` on `machineId` (null: this computer), creating it and its
 * board when the folder is new. Runs inside the caller's transaction.
 */
export const ensureOpenProject = async (
  repos: Repositories,
  id: ProjectId,
  machineId: MachineId | null,
  realPath: string,
  now: Timestamp,
): Promise<{ project: Project; created: boolean }> => {
  await assignMissingKeys(repos);
  const [byPath, maxTab, all] = await Promise.all([
    repos.projects.findByPath(machineId, realPath),
    repos.projects.maxTabIndex(),
    repos.projects.list(),
  ]);
  if (byPath) {
    // A folder of a deleted project comes back as it is, history included.
    const project = { ...reopenProject(byPath, maxTab, now), deletedAt: null };
    await repos.projects.update(project);
    return { project, created: false };
  }
  if (await repos.projects.findById(id)) {
    throw new ConflictError('project', id, 'id already used for another path');
  }
  const key = deriveProjectKey(
    realPath,
    all.map((p) => p.key),
  );
  const project: Project = {
    id,
    path: realPath,
    key,
    numberingProjectId: null,
    taskKey: key,
    color: pickProjectColor(all.map((p) => p.color)),
    remotes: [],
    machineId,
    open: true,
    tabIndex: nextTabIndex(maxTab),
    deletedAt: null,
    createdAt: now,
    lastOpenedAt: now,
  };
  const board: Board = { id: newBoardId(), projectId: id, createdAt: now, updatedAt: now };
  await repos.projects.insert(project);
  await repos.boards.insert(board);
  return { project, created: true };
};

/** Chats of the project that are working now or waiting to; an idle or closed chat does not count. */
const countRunning = async (repos: Repositories, projectId: ProjectId): Promise<number> =>
  (await repos.agents.listByProject(projectId)).filter(
    (a) =>
      a.closedAt === null &&
      (a.status === 'running' || a.status === 'queued' || a.status === 'awaiting_permission'),
  ).length;

const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

export const makeProjectUseCases = ({ repos, tx, clock, ioOfMachine, events }: CoreDeps) => {
  const readRemotes = async (project: Project): Promise<string[]> => {
    const urls = await ioOfMachine(project.machineId).fs.gitRemoteUrls(project.path);
    return [...new Set(urls.map(normalizeRemote).filter((r): r is string => r !== null))];
  };
  /**
   * The project with the normalized git remotes of its folder: read from disk each time for this
   * computer's, and as `refreshRemotes` stored them for a machine's.
   */
  const withRemotes = async (project: Project): Promise<Project> =>
    project.machineId === null ? { ...project, remotes: await readRemotes(project) } : project;
  const listProjects = async (): Promise<Project[]> =>
    Promise.all((await repos.projects.list()).map(withRemotes));
  /**
   * See `joinNumberings`. Matches against the remotes read from this computer's folders now and
   * those stored for machines' folders. Publishes the projects and tasks it changed.
   */
  const joinMatchingNumberings = async (): Promise<void> => {
    const stored = await repos.projects.list();
    if (!stored.some((p) => p.machineId !== null && p.numberingProjectId === null)) return;
    const remotes = new Map((await listProjects()).map((p) => [p.id, p.remotes]));
    const joined = await tx.run(async (r) =>
      joinNumberings(
        r,
        (await r.projects.list()).map((p) => ({ ...p, remotes: remotes.get(p.id) ?? p.remotes })),
        clock.now(),
      ),
    );
    for (const project of joined.projects) {
      events.publish(project.id, { type: 'project.upserted', project });
    }
    for (const task of joined.tasks) {
      events.publish(task.projectId, { type: 'task.upserted', task });
    }
  };
  return {
    listProjects,

    joinNumberings: joinMatchingNumberings,

    /**
     * Reads the git remotes of a machine's projects on the machine and stores those that changed;
     * the server runs it when the machine's link comes up. A project whose folder cannot be read
     * keeps its remotes. A project whose remotes now match another's joins its numbering.
     */
    refreshRemotes: async (machineId: MachineId): Promise<void> => {
      const projects = (await repos.projects.list()).filter((p) => p.machineId === machineId);
      for (const project of projects) {
        let remotes: string[];
        try {
          remotes = await readRemotes(project);
        } catch {
          continue;
        }
        if (remotes.join('\n') === project.remotes.join('\n')) continue;
        await repos.projects.setRemotes(project.id, remotes);
        events.publish(project.id, { type: 'project.upserted', project: { ...project, remotes } });
      }
      await joinMatchingNumberings();
    },

    /** See `assignMissingKeys`; the server runs it as it starts. */
    assignMissingKeys: async (): Promise<Project[]> => {
      const changed = await tx.run(assignMissingKeys);
      for (const project of changed) {
        events.publish(project.id, { type: 'project.upserted', project });
      }
      return changed;
    },

    getProject: async (id: ProjectId): Promise<Project> => {
      const project = await repos.projects.findById(id);
      if (!project) throw new NotFoundError('project', id);
      return withRemotes(project);
    },

    /**
     * Opens a folder of `machineId` (null: this computer). Idempotent on the machine and real
     * path: an already known folder reopens its project.
     */
    openProject: async (
      input: CreateProjectInput,
      machineId: MachineId | null = null,
    ): Promise<{ project: Project; created: boolean }> => {
      const { fs } = ioOfMachine(machineId);
      const realPath = await fs.realDir(untildify(input.path, await fs.home()));
      const result = await tx.run((r) =>
        ensureOpenProject(r, input.id, machineId, realPath, clock.now()),
      );
      let project = await withRemotes(result.project);
      if (machineId !== null) {
        // Reads them now, while the machine answers; they are stored for later listings.
        const remotes = await readRemotes(project);
        await repos.projects.setRemotes(project.id, remotes);
        await joinMatchingNumberings();
        project = { ...((await repos.projects.findById(project.id)) ?? project), remotes };
      }
      events.publish(project.id, { type: 'project.upserted', project });
      return { ...result, project };
    },

    /** Publishes the project when its key or colour changed, which every client shows. */
    updateProject: async (id: ProjectId, patch: UpdateProjectPatch): Promise<Project> => {
      /** Projects whose task keys follow this one's key. */
      let numbered: Project[] = [];
      const updated = await tx.run(async (r) => {
        numbered = [];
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
        if (patch.key !== undefined && patch.key !== project.key) {
          const others = await r.projects.list();
          if (others.some((p) => p.id !== id && p.key === patch.key)) {
            throw new ConflictError('project', id, `key ${patch.key} is taken`);
          }
          project = {
            ...project,
            key: patch.key,
            taskKey: project.numberingProjectId === null ? patch.key : project.taskKey,
          };
          numbered = others
            .filter((p) => p.numberingProjectId === id)
            .map((p) => ({ ...p, taskKey: patch.key ?? p.taskKey }));
        }
        if (patch.color !== undefined) project = { ...project, color: patch.color };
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
      });
      if (patch.key !== undefined || patch.color !== undefined) {
        events.publish(id, { type: 'project.upserted', project: await withRemotes(updated) });
      }
      for (const project of numbered) {
        events.publish(project.id, {
          type: 'project.upserted',
          project: await withRemotes(project),
        });
      }
      return withRemotes(updated);
    },

    /**
     * Deletes projects, the folders of one project together: they are hidden, not erased, so
     * closed tasks, transcripts and search keep working. Refused, with the reason, while any has
     * open tasks or running chats. Ids already deleted are skipped, so a retry is harmless.
     */
    deleteProjects: async (ids: readonly ProjectId[]): Promise<Project[]> => {
      const deleted: Project[] = [];
      await tx.run(async (r) => {
        deleted.length = 0;
        const found: Project[] = [];
        for (const id of ids) {
          const existing = await r.projects.findById(id);
          if (!existing) throw new NotFoundError('project', id);
          if (existing.deletedAt === null) found.push(existing);
        }
        let openTasks = 0;
        let running = 0;
        for (const project of found) {
          openTasks += (await r.tasks.listByProject(project.id, 'open')).length;
          running += await countRunning(r, project.id);
        }
        const reasons = [
          ...(openTasks > 0 ? [plural(openTasks, 'open task')] : []),
          ...(running > 0 ? [plural(running, 'running chat')] : []),
        ];
        if (reasons.length > 0) {
          throw new ConflictError('project', ids.join(','), reasons.join(', '));
        }
        const now = clock.now();
        for (const project of found) {
          const next = { ...closeProject(project), deletedAt: now };
          await r.projects.update(next);
          deleted.push(next);
        }
      });
      const result = [...deleted];
      for (const project of result) {
        events.publish(project.id, {
          type: 'project.upserted',
          project: await withRemotes(project),
        });
      }
      return result;
    },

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
  };
};

export type ProjectUseCases = ReturnType<typeof makeProjectUseCases>;
