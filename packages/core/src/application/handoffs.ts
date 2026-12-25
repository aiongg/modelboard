import { AgentId, HandoffData } from '@modelboard/shared';
import type { TaskEvent, TaskEventId, TaskHandoff, TaskId, Timestamp } from '@modelboard/shared';
import { NotFoundError } from '../domain/errors.ts';
import type { CoreDeps } from './deps.ts';

/** More handoffs than any task has. */
const TASK_HANDOFFS_MAX = 1_000;
/** Lines a search reads at most, newest first, before it checks them word by word. */
const SEARCH_LINES_MAX = 300;

const handoffOf = (event: TaskEvent): TaskHandoff[] => {
  if (event.type !== 'session_ended') return [];
  const data = HandoffData.safeParse(event.payload);
  if (!data.success) return [];
  const session = AgentId.safeParse(event.actor);
  return [
    {
      id: event.id,
      taskId: event.taskId,
      at: event.at,
      agentId: session.success ? session.data : null,
      data: data.data,
    },
  ];
};

/** All a handoff says, for a search. */
const textOf = (data: HandoffData): string => Object.values(data).flat().join('\n').toLowerCase();

/** What the sessions of tasks left the ones after them, from the tasks' journals. */
export const makeHandoffUseCases = ({ repos }: Pick<CoreDeps, 'repos'>) => ({
  /** Every handoff of the task, newest first. */
  listHandoffs: async (taskId: TaskId, before?: Timestamp): Promise<TaskHandoff[]> =>
    (await repos.taskEvents.listHandoffs({ taskId, before }, TASK_HANDOFFS_MAX)).flatMap(handoffOf),

  /** Handoffs with every word of `query`, newest first; `taskId` null: of every task. */
  searchHandoffs: async (
    taskId: TaskId | null,
    query: string,
    before?: Timestamp,
  ): Promise<TaskHandoff[]> => {
    const words = query.split(/\s+/).filter((word) => word !== '');
    const lines = await repos.taskEvents.listHandoffs({ taskId, before, words }, SEARCH_LINES_MAX);
    // The stored line also holds the fields' names, which are not the handoff's words.
    return lines
      .flatMap(handoffOf)
      .filter(({ data }) => words.every((word) => textOf(data).includes(word.toLowerCase())));
  },

  getHandoff: async (id: TaskEventId): Promise<TaskHandoff> => {
    const event = await repos.taskEvents.findById(id);
    const [handoff] = event ? handoffOf(event) : [];
    if (!handoff) throw new NotFoundError('handoff', id);
    return handoff;
  },
});

export type HandoffUseCases = ReturnType<typeof makeHandoffUseCases>;
