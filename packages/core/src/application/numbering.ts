import { childPath, taskKey } from '@modelboard/shared';
import type { Project, Task, TaskId, Timestamp } from '@modelboard/shared';
import { NotFoundError } from '../domain/errors.ts';
import { numberingFor } from '../domain/machine-snapshot.ts';
import type { Repositories } from '../domain/ports.ts';
import { pathOf, withAlias } from './tasks.ts';

export interface JoinedNumberings {
  projects: Project[];
  tasks: Task[];
}

/** The last dotted segment of `path` when it sits right under `parentPath`. */
const segmentUnder = (parentPath: string, path: string | null): number | undefined => {
  if (!path?.startsWith(`${parentPath}.`)) return undefined;
  const rest = path.slice(parentPath.length + 1);
  return /^\d+$/.test(rest) ? Number(rest) : undefined;
};

/** The tasks, parents before their children, then by number. */
const parentsFirst = (tasks: readonly Task[]): Task[] => {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const depth = (task: Task): number => {
    let d = 0;
    for (
      let parent = task.parentId && byId.get(task.parentId);
      parent && d <= tasks.length;
      parent = parent.parentId && byId.get(parent.parentId)
    ) {
      d += 1;
    }
    return d;
  };
  return tasks
    .map((task) => ({ task, depth: depth(task) }))
    .sort(
      (a, b) =>
        a.depth - b.depth ||
        a.task.number - b.task.number ||
        a.task.id.localeCompare(b.task.id),
    )
    .map((x) => x.task);
};

/**
 * Moves the tasks of `project` into `numbering`'s numbering: top-level tasks take its next
 * numbers, sub-tasks its next sub-task numbers and keep their segment under their parent. Each
 * earlier key becomes an alias. The project must already point at `numbering`.
 */
const renumber = async (
  r: Repositories,
  project: Project,
  numbering: Project,
  now: Timestamp,
): Promise<Task[]> => {
  const tasks = await r.tasks.listByProject(project.id, 'all');
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const placed = new Map<TaskId, Task>();
  for (const task of parentsFirst(tasks)) {
    const parentOld = task.parentId === null ? undefined : byId.get(task.parentId);
    const parentNew = parentOld && placed.get(parentOld.id);
    let number = task.number;
    let path = pathOf(task);
    if (task.parentId === null) {
      const taken = await r.projects.takeTaskNumber(project.id);
      if (taken === undefined) throw new NotFoundError('project', project.id);
      number = taken;
      path = String(taken);
    } else if (parentOld && parentNew) {
      const taken = await r.projects.takeSubtaskNumber(project.id);
      if (taken === undefined) throw new NotFoundError('project', project.id);
      number = taken;
      const segment =
        segmentUnder(pathOf(parentOld), task.path) ?? (await r.tasks.takeChildNumber(parentOld.id));
      if (segment === undefined) throw new NotFoundError('task', parentOld.id);
      path = childPath(pathOf(parentNew), segment);
    }
    // A sub-task of another project's task keeps its path.
    const before = taskKey(project.key, task);
    const after = taskKey(numbering.key, { number, path });
    const next: Task = {
      ...task,
      number,
      path,
      aliases: withAlias(task.aliases, before, after),
      updatedAt: now,
    };
    await r.tasks.update(next);
    placed.set(task.id, next);
  }
  return [...placed.values()];
};

/**
 * Machine projects that number their own tasks join the numbering of a project that shares a git
 * remote with them (`numberingFor`), as an imported machine's projects do: the hub's, else a
 * machine project opened before them. Their tasks are renumbered in it, keeping their earlier
 * keys as aliases. A project that numbers another's tasks keeps its own numbering.
 *
 * `projects` are every project with its remotes. Runs inside the caller's transaction; a second
 * run finds nothing to do.
 */
export const joinNumberings = async (
  r: Repositories,
  projects: readonly Project[],
  now: Timestamp,
): Promise<JoinedNumberings> => {
  const all = new Map(projects.map((p) => [p.id, p]));
  const numbersOthers = new Set(projects.flatMap((p) => p.numberingProjectId ?? []));
  const joiners = projects
    .filter(
      (p) => p.machineId !== null && p.numberingProjectId === null && !numbersOthers.has(p.id),
    )
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const joined: JoinedNumberings = { projects: [], tasks: [] };
  for (const joiner of joiners) {
    const numbering = numberingFor(
      joiner.remotes,
      [...all.values()].filter(
        (p) => p.id !== joiner.id && (p.machineId === null || p.createdAt < joiner.createdAt),
      ),
    );
    if (!numbering) continue;
    const project = { ...joiner, numberingProjectId: numbering.id, taskKey: numbering.key };
    await r.projects.update(project);
    all.set(project.id, project);
    numbersOthers.add(numbering.id);
    joined.projects.push(project);
    joined.tasks.push(...(await renumber(r, project, numbering, now)));
  }
  return joined;
};
