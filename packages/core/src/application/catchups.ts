import { CatchupText } from '@modelboard/shared';
import type { Actor, TaskCatchup, TaskId } from '@modelboard/shared';
import { NO_COVERS } from '../domain/catchup.ts';
import type { StoredCatchup } from '../domain/catchup.ts';
import { InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type { CoreDeps } from './deps.ts';

/** The catch-up as clients see it: the stored row without the refresh cursor. */
export const publicCatchup = ({ covers: _covers, ...catchup }: StoredCatchup): TaskCatchup =>
  catchup;

export const makeCatchupUseCases = ({ repos, tx, clock, events }: CoreDeps) => ({
  /** Null while nothing has written the task's catch-up. */
  getCatchup: async (taskId: TaskId): Promise<TaskCatchup | null> => {
    const stored = await repos.taskCatchups.find(taskId);
    return stored ? publicCatchup(stored) : null;
  },

  /** Replaces the catch-up text; the refresh cursor and refresh state stay as they are. */
  writeCatchup: async (taskId: TaskId, text: string, actor: Actor): Promise<TaskCatchup> => {
    const parsed = CatchupText.safeParse(text);
    if (!parsed.success) throw new InvalidInputError('The catch-up text is too long');
    const { catchup, projectId } = await tx.run(async (r) => {
      const task = await r.tasks.findById(taskId);
      if (!task) throw new NotFoundError('task', taskId);
      const stored: StoredCatchup = {
        taskId,
        refreshStartedAt: null,
        refreshError: null,
        covers: NO_COVERS,
        ...(await r.taskCatchups.find(taskId)),
        text: parsed.data,
        updatedAt: clock.now(),
        updatedBy: actor,
      };
      await r.taskCatchups.save(stored);
      return { catchup: publicCatchup(stored), projectId: task.projectId };
    });
    events.publish(projectId, { type: 'task.catchup', catchup });
    return catchup;
  },
});

export type CatchupUseCases = ReturnType<typeof makeCatchupUseCases>;
