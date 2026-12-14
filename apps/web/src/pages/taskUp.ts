import { taskKey, type ProjectId, type Task, type TaskId } from '@modelboard/shared';
import { taskPath } from '../lib/routing/routes.ts';
import type { Router } from '../lib/routing/router.svelte.ts';

/** Where a sub-task's up arrow leads: its direct parent task. */
export interface UpLink {
  readonly path: string;
  /** Names the parent, for the arrow's label and tooltip. */
  readonly label: string;
}

type TaskOf = (id: TaskId) => Pick<Task, 'projectId' | 'number' | 'path' | 'title'> | undefined;

/** The up link of task `parentId`'s child; null for a top-level task. */
export const upLink = (
  parentId: TaskId | null | undefined,
  taskOf: TaskOf,
  projectKeyOf: (id: ProjectId) => string | undefined,
): UpLink | null => {
  if (!parentId) return null;
  const parent = taskOf(parentId);
  const key = parent ? projectKeyOf(parent.projectId) : undefined;
  return {
    path: taskPath(parentId),
    label:
      parent && key ? `Up to ${taskKey(key, parent)}: ${parent.title}` : 'Up to the parent task',
  };
};

/**
 * Opens the parent. When the parent opened this sub-task, that is going back, so up and back
 * do not pile up history entries.
 */
export const goUp = (router: Router, up: UpLink): void => {
  if (router.from === up.path) router.back();
  else router.navigate(up.path);
};
