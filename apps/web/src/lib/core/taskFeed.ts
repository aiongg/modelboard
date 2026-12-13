import {
  deriveTaskStatus,
  type AgentId,
  type Ask,
  type FeedAgent,
  type Task,
  type TaskBriefExcerpt,
  type TaskDependency,
  type TaskFeedMessage,
  type TaskId,
  type TaskRef,
  type TaskStatus,
} from '@modelboard/shared';
import { mergeFeedAgent } from './taskWrites.ts';

/** What one instance's task feed has said so far, asks aside (`AsksStore` keeps those). */
export interface FeedState {
  /** Open tasks, and tasks closed since the snapshot. */
  readonly tasks: ReadonlyMap<TaskId, Task>;
  readonly dependencies: readonly TaskDependency[];
  /** Tasks depended on, from any project, as the snapshot found them. */
  readonly targets: ReadonlyMap<TaskId, TaskRef>;
  /** Sessions of the tasks, and chats (agents without a task). */
  readonly agents: ReadonlyMap<AgentId, FeedAgent>;
  readonly briefs: ReadonlyMap<TaskId, TaskBriefExcerpt>;
}

/** The newest of a task's sessions. */
export const newestSession = <T extends { readonly createdAt: string }>(
  sessions: readonly T[],
): T | undefined =>
  sessions.reduce<T | undefined>(
    (latest, s) => (latest === undefined || s.createdAt > latest.createdAt ? s : latest),
    undefined,
  );

export const EMPTY_FEED: FeedState = {
  tasks: new Map(),
  dependencies: [],
  targets: new Map(),
  agents: new Map(),
  briefs: new Map(),
};

export const withEntry = <K, V>(
  map: ReadonlyMap<K, V>,
  key: K,
  value: V | undefined,
): Map<K, V> => {
  const next = new Map(map);
  if (value === undefined) next.delete(key);
  else next.set(key, value);
  return next;
};

/** A task from an event or a write's answer; an older copy than the one known is ignored. */
export const withTask = (state: FeedState, task: Task): FeedState => {
  const known = state.tasks.get(task.id);
  if (known && known.updatedAt > task.updatedAt) return state;
  return { ...state, tasks: withEntry(state.tasks, task.id, task) };
};

/** An agent from an event; see `mergeFeedAgent` for agents of earlier releases' workers. */
/** The state with the agent upserted; a closed chat leaves it. */
export const withAgent = (state: FeedState, agent: FeedAgent): FeedState => ({
  ...state,
  agents: withEntry(
    state.agents,
    agent.id,
    agent.closedAt === null ? mergeFeedAgent(state.agents.get(agent.id), agent) : undefined,
  ),
});

/** The state after one feed message; a snapshot replaces everything. */
export const reduceFeed = (state: FeedState, message: TaskFeedMessage): FeedState => {
  switch (message.type) {
    case 'snapshot':
      return {
        tasks: new Map(message.tasks.map((t) => [t.id, t])),
        dependencies: message.dependencies,
        targets: new Map(message.dependsOn.map((t) => [t.id, t])),
        agents: new Map([...message.sessions, ...message.chats].map((a) => [a.id, a])),
        briefs: new Map(message.briefs.map((b) => [b.taskId, b])),
      };
    case 'task.upserted':
      return withTask(state, message.task);
    case 'ask.upserted':
      return state;
    case 'agent.upserted':
      return withAgent(state, message.agent);
    case 'brief.upserted': {
      const { brief } = message;
      const known = state.briefs.get(brief.taskId);
      if (known && known.itemId !== brief.itemId && known.createdAt <= brief.createdAt)
        return state;
      return { ...state, briefs: withEntry(state.briefs, brief.taskId, brief) };
    }
    case 'task.event': {
      const { event } = message;
      const dependsOnId = event.payload['dependsOnId'];
      if (typeof dependsOnId !== 'string') return state;
      const others = state.dependencies.filter(
        (d) => !(d.taskId === event.taskId && d.dependsOnId === dependsOnId),
      );
      return {
        ...state,
        dependencies:
          event.type === 'dependency_added'
            ? [
                ...others,
                { taskId: event.taskId, dependsOnId: dependsOnId as TaskId, createdAt: event.at },
              ]
            : others,
      };
    }
  }
};

/** What a task's status derives from, gathered across feeds. */
export interface StatusSources {
  sessionsOf(taskId: TaskId): readonly FeedAgent[];
  openAsksOf(taskId: TaskId): readonly Ask[];
  /** Ids the task waits on. */
  dependsOn(taskId: TaskId): readonly TaskId[];
  /** Whether a task is closed; unknown tasks count as open. */
  isClosed(taskId: TaskId): boolean;
  openChildren(taskId: TaskId): number;
}

export const taskStatus = (task: Task, sources: StatusSources): TaskStatus =>
  deriveTaskStatus({
    task,
    sessions: sources.sessionsOf(task.id),
    openAsks: sources.openAsksOf(task.id),
    openDependencies: sources.dependsOn(task.id).filter((id) => !sources.isClosed(id)).length,
    openChildren: sources.openChildren(task.id),
  });

const CHAT_TASK = { lifecycle: 'open', review: null, stall: null, lastTurn: null } as const;

/** A chat's status in the same terms as a task's: its one session decides it. */
export const chatStatus = (agent: FeedAgent): TaskStatus =>
  deriveTaskStatus({
    task: CHAT_TASK,
    sessions: [agent],
    openAsks: [],
    openDependencies: 0,
    openChildren: 0,
  });

/** How each status reads. */
export const TASK_STATUS_LABEL: Readonly<Record<TaskStatus, string>> = {
  done: 'Done',
  dropped: 'Dropped',
  asks_you: 'Asks you',
  review: 'Review',
  stalled: 'Stalled',
  working: 'Working',
  queued: 'Queued',
  waiting: 'Waiting',
  reported: 'Reported',
  todo: 'To do',
};

/** Items grouped by `key`, in their order. */
export const groupBy = <K, V>(items: Iterable<V>, key: (item: V) => K | null): Map<K, V[]> => {
  const groups = new Map<K, V[]>();
  for (const item of items) {
    const k = key(item);
    if (k === null) continue;
    const list = groups.get(k);
    if (list) list.push(item);
    else groups.set(k, [item]);
  }
  return groups;
};

/** Every machine's feed as one: tasks, agents and briefs by id, and what each task waits on. */
export const mergeFeeds = (
  feeds: Iterable<FeedState>,
): {
  tasks: ReadonlyMap<TaskId, Task>;
  agents: ReadonlyMap<AgentId, FeedAgent>;
  briefs: ReadonlyMap<TaskId, TaskBriefExcerpt>;
  dependsOn: ReadonlyMap<TaskId, TaskId[]>;
  targets: ReadonlyMap<TaskId, TaskRef>;
} => {
  const all = [...feeds];
  return {
    tasks: new Map(all.flatMap((f) => [...f.tasks])),
    agents: new Map(all.flatMap((f) => [...f.agents])),
    briefs: new Map(all.flatMap((f) => [...f.briefs])),
    targets: new Map(all.flatMap((f) => [...f.targets])),
    dependsOn: new Map(
      [
        ...groupBy(
          all.flatMap((f) => f.dependencies),
          (d) => d.taskId,
        ),
      ].map(([id, deps]) => [id, deps.map((d) => d.dependsOnId)]),
    ),
  };
};

/** Items by their id. */
export const byId = <K, T extends { readonly id: K }>(items: Iterable<T>): Map<K, T> =>
  new Map([...items].map((item) => [item.id, item]));
