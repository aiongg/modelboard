import {
  catchupHead,
  AgentId,
  dependencyCycle,
  ITEM_KIND_SPECS,
  NOTE_DEFAULT_DATA,
  newItemId,
  taskKey,
  TaskId,
  parseTaskKey,
  childPath,
  newTaskEventId,
  CLOSED_TASKS_MAX,
  TASK_BRIEF_EXCERPT_MAX,
  TASK_FEED_CHATS_MAX,
  TASK_JOURNAL_PAGE,
  TASK_LABELS_MAX,
  waitsOnOwner,
} from '@modelboard/shared';
import type {
  TaskCatchupHead,
  Actor,
  Agent,
  AgentStatus,
  Ask,
  AskAnswer,
  BoardEvent,
  BoardSlot,
  CloseTaskInput,
  CreateTaskInput,
  Effort,
  ModelId,
  ItemId,
  NoteItem,
  OpenAskInput,
  ProjectEvent,
  ProjectId,
  Task,
  TaskDependency,
  TaskDetailResponse,
  TaskEvent,
  TaskEventId,
  TaskEventType,
  TaskListFilter,
  TaskStall,
  TaskTurn,
  Timestamp,
  UpdateTaskPatch,
  AskId,
  ListTasksResponse,
  BoardItem,
  FeedAgent,
  TaskBriefExcerpt,
  TaskFeedSnapshot,
} from '@modelboard/shared';
import { nextZ } from '../domain/board-item.ts';
import { ConflictError, InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type { StoredCatchup } from '../domain/catchup.ts';
import type { Repositories } from '../domain/ports.ts';
import { decideClose } from '../domain/task.ts';
import { makeCatchupUseCases, publicCatchup } from './catchups.ts';
import { makeHandoffUseCases } from './handoffs.ts';
import type { CoreDeps } from './deps.ts';

/** Project events a transaction produced, published once it committed. */
type Published = ({ projectId: ProjectId; event: ProjectEvent } | { board: BoardEvent })[];

const isSession = (actor: Actor): actor is AgentId => AgentId.safeParse(actor).success;

/** What `changeBrief` changes; fields left out stay. */
export interface BriefChange {
  /** The journal line's id, so a retry changes nothing. */
  changeId: TaskEventId;
  title?: string;
  brief?: string;
  startWhenReady?: boolean;
  /** What the first session starts with; only before it starts. */
  sessionModel?: ModelId;
  sessionEffort?: Effort;
}

/** A journal line, stored in the caller's transaction and added to `out` for publishing. */
const journal = async (
  r: Repositories,
  out: Published,
  task: Pick<Task, 'id' | 'projectId'>,
  actor: Actor,
  type: TaskEventType,
  payload: Record<string, unknown>,
  at: Timestamp,
): Promise<TaskEvent> => {
  const event: TaskEvent = { id: newTaskEventId(), taskId: task.id, at, actor, type, payload };
  await r.taskEvents.insert(event);
  out.push({ projectId: task.projectId, event: { type: 'task.event', event } });
  return event;
};

const upserted = (out: Published, task: Task): void => {
  out.push({ projectId: task.projectId, event: { type: 'task.upserted', task } });
};

const mustFind = async (r: Repositories, id: TaskId): Promise<Task> => {
  const task = await r.tasks.findById(id);
  if (!task) throw new NotFoundError('task', id);
  return task;
};

/** The session `actor` names, when it is one; the owner, the system and plugins have none. */
const sessionOf = async (r: Repositories, actor: Actor): Promise<Agent | undefined> =>
  isSession(actor) ? r.agents.findById(actor) : undefined;

/** Statuses of a session that is doing something: after a merge, only the newest may. */
const BUSY: ReadonlySet<AgentStatus> = new Set(['running', 'queued']);

const isBusy = (session: Agent): boolean => BUSY.has(session.status) || waitsOnOwner(session);

/**
 * A retried merge's `stop`: the sessions the merge brought from `source` that are still busy,
 * but the caller's. The `merged` journal line on the target names them.
 */
const stopAgain = async (
  r: Repositories,
  source: Task,
  target: Task,
  actor: Actor,
): Promise<AgentId[]> => {
  const [lines, current] = await Promise.all([
    r.taskEvents.listSince(['merged'], source.closedAt ?? source.updatedAt),
    r.agents.listByTasks([target.id]),
  ]);
  const line = lines.find((e) => e.taskId === target.id && e.payload['from'] === source.id);
  const moved = line?.payload['sessions'];
  if (!Array.isArray(moved)) return [];
  return current
    .filter((s) => moved.includes(s.id) && isBusy(s) && s.id !== actor)
    .map((s) => s.id);
};

/** Unique values, first occurrence first. */
const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

/** What follows the project key in the task's key. */
export const pathOf = (task: Pick<Task, 'number' | 'path'>): string =>
  task.path ?? String(task.number);

/** `aliases` with `key` first, without `current`, within the cap. */
export const withAlias = (aliases: readonly string[], key: string, current: string): string[] =>
  unique([key, ...aliases])
    .filter((alias) => alias !== current)
    .slice(0, TASK_LABELS_MAX);

/**
 * The number, path and aliases of `task`, under its current parent, once it moves under `parent`
 * (null: top level). A top-level task takes the project's next number; a sub-task its parent's
 * next sub-task number. Its earlier key becomes an alias.
 */
const placement = async (
  r: Repositories,
  task: Task,
  parent: Task | null,
  projectKey: string,
): Promise<Pick<Task, 'number' | 'path' | 'aliases'>> => {
  let number: number;
  let path: string;
  if (parent === null) {
    const taken = await r.projects.takeTaskNumber(task.projectId);
    if (taken === undefined) throw new NotFoundError('project', task.projectId);
    number = taken;
    path = String(number);
  } else {
    const [child, sub] = await Promise.all([
      r.tasks.takeChildNumber(parent.id),
      task.parentId === null ? r.projects.takeSubtaskNumber(task.projectId) : task.number,
    ]);
    if (child === undefined) throw new NotFoundError('task', parent.id);
    if (sub === undefined) throw new NotFoundError('project', task.projectId);
    number = sub;
    path = childPath(pathOf(parent), child);
  }
  const before = taskKey(projectKey, task);
  const after = taskKey(projectKey, { number, path });
  return { number, path, aliases: withAlias(task.aliases, before, after) };
};

/**
 * After tasks moved, saved, the paths below `root` follow them at every depth, keeping each
 * sub-task's number under its parent; each earlier key becomes an alias. `before` has the paths
 * the moved tasks had. A sub-task whose path does not match its parent's, such as one a worker on
 * an earlier release moved, takes a new number.
 */
const repathBelow = async (
  r: Repositories,
  out: Published,
  root: Task,
  before: ReadonlyMap<TaskId, string>,
  projectKey: string,
  now: Timestamp,
): Promise<void> => {
  const below = await r.tasks.findByIds(await r.tasks.descendantIds(root.id));
  const children = new Map<TaskId, Task[]>();
  for (const task of below) {
    if (task.parentId === null) continue;
    children.set(task.parentId, [...(children.get(task.parentId) ?? []), task]);
  }
  const queue = [{ task: root, oldPath: before.get(root.id) ?? pathOf(root) }];
  for (let item = queue.shift(); item; item = queue.shift()) {
    const newPath = pathOf(item.task);
    const segment = (path: string | null, prefix: string): string | undefined => {
      if (!path?.startsWith(`${prefix}.`)) return undefined;
      const rest = path.slice(prefix.length + 1);
      return /^\d+$/.test(rest) ? rest : undefined;
    };
    for (const child of children.get(item.task.id) ?? []) {
      const childOld = pathOf(child);
      let path: string;
      if (segment(child.path, newPath) !== undefined) {
        path = childOld;
      } else {
        const kept = segment(child.path, item.oldPath);
        const n = kept === undefined ? await r.tasks.takeChildNumber(item.task.id) : Number(kept);
        if (n === undefined) throw new NotFoundError('task', item.task.id);
        path = childPath(newPath, n);
      }
      let next = child;
      if (path !== childOld) {
        const before = taskKey(projectKey, child);
        next = {
          ...child,
          path,
          aliases: withAlias(child.aliases, before, taskKey(projectKey, { ...child, path })),
          updatedAt: now,
        };
        await r.tasks.update(next);
        upserted(out, next);
      }
      queue.push({ task: next, oldPath: before.get(child.id) ?? childOld });
    }
  }
};

const sameAnswer = (a: AskAnswer, b: AskAnswer): boolean =>
  a.optionId === b.optionId && a.text === b.text;

/** The agent as the task feed carries it. */
export const feedAgent = (agent: Agent): FeedAgent => ({
  id: agent.id,
  projectId: agent.projectId,
  taskId: agent.taskId,
  role: agent.role,
  title: agent.title,
  status: agent.status,
  turnStartedAt: agent.turnStartedAt,
  backgroundJobs: agent.backgroundJobs,
  waitingPrompts: agent.waitingPrompts,
  lastActivityAt: agent.lastActivityAt,
  closedAt: agent.closedAt,
  createdAt: agent.createdAt,
});

/** The start of a task's note card, as the task feed carries it; undefined for other items. */
export const briefExcerpt = (item: BoardItem): TaskBriefExcerpt | undefined =>
  item.kind === 'note' && item.taskId !== null
    ? {
        taskId: item.taskId,
        itemId: item.id,
        text: item.data.text.slice(0, TASK_BRIEF_EXCERPT_MAX),
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      }
    : undefined;

/** Empties the board slots of these tasks; the board's event goes out when one was there. */
const leaveBoard = async (
  r: Repositories,
  out: Published,
  ids: readonly TaskId[],
): Promise<void> => {
  const removed = await r.boardSlots.remove(ids.map((id) => ({ kind: 'task', id })));
  if (removed > 0) out.push({ board: { type: 'board.slots', slots: await r.boardSlots.list() } });
};

/** The heads of catch-ups that have text. */
const headsOf = (catchups: readonly StoredCatchup[]): TaskCatchupHead[] =>
  catchups.flatMap((c) => {
    const text = catchupHead(c.text);
    return text === '' ? [] : [{ taskId: c.taskId, text }];
  });

/** The task's brief: its first note card. */
const briefOf = async (r: Repositories, id: TaskId): Promise<NoteItem | null> =>
  (await r.items.listByTasks([id])).find((item): item is NoteItem => item.kind === 'note') ?? null;

export const makeTaskUseCases = (deps: CoreDeps) => {
  const { repos, tx, clock, events, boardEvents } = deps;
  /** Runs `work` in a transaction, then publishes what it produced. */
  const commit = async <T>(work: (r: Repositories, out: Published) => Promise<T>): Promise<T> => {
    const { result, out } = await tx.run(async (r) => {
      const out: Published = [];
      return { result: await work(r, out), out };
    });
    for (const p of out) {
      if ('board' in p) boardEvents.publishBoard(p.board);
      else events.publish(p.projectId, p.event);
    }
    return result;
  };

  return {
    ...makeCatchupUseCases(deps),
    ...makeHandoffUseCases(deps),

    /**
     * Every project's open tasks with what their statuses derive from, the latest chats, and
     * the start of each task's brief: what the side nav and the board list.
     */
    readFeed: async (): Promise<TaskFeedSnapshot> => {
      const [tasks, chats] = await Promise.all([
        repos.tasks.listOpen(),
        repos.agents.listChats(TASK_FEED_CHATS_MAX),
      ]);
      const ids = tasks.map((t) => t.id);
      const [dependencies, asks, sessions, notes, catchups] = await Promise.all([
        repos.taskDependencies.listByTasks(ids),
        repos.asks.listByTasks(ids, true),
        repos.agents.listByTasks(ids),
        repos.items.listByTasks(ids, ['note']),
        repos.taskCatchups.findMany(ids),
      ]);
      const targets = await repos.tasks.findByIds([
        ...new Set(dependencies.map((d) => d.dependsOnId)),
      ]);
      const briefs = new Map<TaskId, TaskBriefExcerpt>();
      for (const note of notes) {
        const brief = briefExcerpt(note);
        if (brief && !briefs.has(brief.taskId)) briefs.set(brief.taskId, brief);
      }
      return {
        tasks,
        dependencies,
        dependsOn: targets.map(({ id, projectId, lifecycle }) => ({ id, projectId, lifecycle })),
        asks,
        sessions: sessions.map(feedAgent),
        chats: chats.map(feedAgent),
        briefs: [...briefs.values()],
        catchupHeads: headsOf(catchups),
      };
    },

    /** Closed tasks of every project, newest closure first. */
    listClosed: (): Promise<Task[]> => repos.tasks.listClosed(CLOSED_TASKS_MAX),

    /** The project's tasks and what their statuses derive from. */
    listTasks: async (
      projectId: ProjectId,
      lifecycle: TaskListFilter,
    ): Promise<ListTasksResponse> => {
      const [project, tasks] = await Promise.all([
        repos.projects.findById(projectId),
        repos.tasks.listByProject(projectId, lifecycle),
      ]);
      if (!project) throw new NotFoundError('project', projectId);
      const ids = tasks.map((t) => t.id);
      const [dependencies, asks, sessions] = await Promise.all([
        repos.taskDependencies.listByTasks(ids),
        repos.asks.listByTasks(ids, true),
        repos.agents.listByTasks(ids),
      ]);
      const targets = await repos.tasks.findByIds([
        ...new Set(dependencies.map((d) => d.dependsOnId)),
      ]);
      const dependsOn = targets.map(({ id, projectId: p, lifecycle: l }) => ({
        id,
        projectId: p,
        lifecycle: l,
      }));
      return { tasks, dependencies, dependsOn, asks, sessions };
    },

    /**
     * The task a tool's `taskId` argument names: an id, a key (`AT-20`, `MB-40.75`) or an
     * earlier key of a task, in any case. A key is unique on the board; a task's current key
     * wins over another task's alias of it.
     */
    resolveRef: async (ref: string): Promise<Task> => {
      const text = ref.trim();
      const id = TaskId.safeParse(text);
      if (id.success) {
        const task = await repos.tasks.findById(id.data);
        if (!task) throw new InvalidInputError(`No task ${text} on this board`);
        return task;
      }
      const key = parseTaskKey(text);
      if (!key) {
        throw new InvalidInputError(
          `"${text}" is not a task id or key; a key looks like AT-20 or MB-40.75`,
        );
      }
      const [task] = await repos.tasks.findByKey(key.projectKey, key.path);
      if (!task) throw new InvalidInputError(`No task ${key.projectKey}-${key.path} on this board`);
      return task;
    },

    getTask: async (id: TaskId): Promise<TaskDetailResponse> => {
      const [
        task,
        cards,
        asks,
        children,
        dependencies,
        sessions,
        journalLines,
        handoffCount,
        catchup,
      ] = await Promise.all([
        repos.tasks.findById(id),
        repos.items.listByTasks([id]),
        repos.asks.listByTasks([id], false),
        repos.tasks.listChildren([id]),
        repos.taskDependencies.listByTasks([id]),
        repos.agents.listByTasks([id]),
        repos.taskEvents.listByTask(id, TASK_JOURNAL_PAGE),
        repos.taskEvents.countHandoffs(id),
        repos.taskCatchups.find(id),
      ]);
      if (!task) throw new NotFoundError('task', id);
      const dependsOn = await repos.tasks.findByIds(dependencies.map((d) => d.dependsOnId));
      const related = await repos.taskCatchups.findMany([
        ...new Set([...children, ...dependsOn].map((t) => t.id)),
      ]);
      return {
        task,
        cards,
        asks,
        children,
        dependsOn,
        sessions,
        journal: journalLines,
        handoffCount,
        catchup: catchup ? publicCatchup(catchup) : null,
        catchupHeads: headsOf(related),
      };
    },

    /**
     * Idempotent on the task id. Takes the project's next number; with a brief, also creates
     * the task's first note card. A task created by a session gets that session's task as
     * requester.
     */
    createTask: (
      projectId: ProjectId,
      input: CreateTaskInput,
      actor: Actor,
    ): Promise<{ task: Task; brief: NoteItem | null; created: boolean }> =>
      commit(async (r, out) => {
        const existing = await r.tasks.findById(input.id);
        if (existing) {
          if (existing.projectId !== projectId) {
            throw new ConflictError('task', input.id, 'id already used in another project');
          }
          return { task: existing, brief: await briefOf(r, existing.id), created: false };
        }
        const now = clock.now();
        const parentId = input.parentId ?? null;
        const dependsOn = [...new Set(input.dependsOn ?? [])];
        const board = await r.boards.findByProject(projectId);
        if (!board) throw new NotFoundError('project', projectId);
        const [parent, targets, maxRank, session, briefTaken, maxZ] = await Promise.all([
          parentId === null ? undefined : r.tasks.findById(parentId),
          r.tasks.findByIds(dependsOn),
          input.rank === undefined ? r.tasks.maxRank(projectId, parentId) : null,
          sessionOf(r, actor),
          input.briefItemId === undefined ? undefined : r.items.findById(input.briefItemId),
          input.brief === undefined ? null : r.items.maxZ(board.id),
        ]);
        if (parentId !== null && parent?.projectId !== projectId) {
          throw new InvalidInputError(`Parent ${parentId} is not a task of this project`);
        }
        if (targets.length !== dependsOn.length) {
          throw new InvalidInputError('A dependency is not a task');
        }
        if (briefTaken) throw new ConflictError('item', briefTaken.item.id, 'id already used');
        const [number, child] = await Promise.all([
          parent ? r.projects.takeSubtaskNumber(projectId) : r.projects.takeTaskNumber(projectId),
          parent ? r.tasks.takeChildNumber(parent.id) : undefined,
        ]);
        if (number === undefined) throw new NotFoundError('project', projectId);
        const task: Task = {
          id: input.id,
          projectId,
          number,
          path: parent && child !== undefined ? childPath(pathOf(parent), child) : String(number),
          parentId,
          requesterId: session?.taskId ?? null,
          rank: input.rank ?? (maxRank ?? 0) + 1,
          title: input.title,
          state: '',
          lifecycle: 'open',
          startWhenReady: input.startWhenReady ?? false,
          sessionModel: input.sessionModel ?? null,
          sessionEffort: input.sessionEffort ?? null,
          ownerReview: input.ownerReview ?? false,
          priority: input.priority ?? null,
          starred: input.starred ?? false,
          createdBy: actor,
          aliases: input.aliases ?? [],
          labels: input.labels ?? [],
          pluginData: {},
          closedBy: null,
          closedAt: null,
          closeSummary: null,
          closeEvidence: [],
          review: null,
          lastTurn: null,
          stall: null,
          seenAt: null,
          mergedInto: null,
          createdAt: now,
          updatedAt: now,
        };
        await r.tasks.insert(task);
        upserted(out, task);
        await r.taskDependencies.replace(
          task.id,
          dependsOn.map((dependsOnId) => ({ taskId: task.id, dependsOnId, createdAt: now })),
        );
        let brief: NoteItem | null = null;
        if (input.brief !== undefined) {
          const size = ITEM_KIND_SPECS.note.defaultSize;
          brief = {
            id: input.briefItemId ?? newItemId(),
            boardId: board.id,
            kind: 'note',
            x: 0,
            y: 0,
            ...size,
            z: nextZ(maxZ ?? null),
            data: { text: input.brief, color: NOTE_DEFAULT_DATA.color },
            taskId: task.id,
            pinned: false,
            sourceSessionId: session?.id ?? null,
            supersedesId: null,
            createdAt: now,
            updatedAt: now,
          };
          await r.items.insert(brief);
          out.push({ projectId, event: { type: 'card.upserted', item: brief } });
        }
        await journal(r, out, task, actor, 'created', { title: task.title, dependsOn }, now);
        return { task, brief, created: true };
      }),

    /** Absolute values. A new parent must be in the task's project and not below the task. */
    updateTask: (id: TaskId, patch: UpdateTaskPatch, actor: Actor): Promise<Task> =>
      commit(async (r, out) => {
        const existing = await mustFind(r, id);
        const now = clock.now();
        const { parentId, rank, ...fields } = patch;
        const changed = Object.fromEntries(
          Object.entries(fields).filter(([, value]) => value !== undefined),
        ) as Partial<Task>;
        let task: Task = { ...existing, ...changed, updatedAt: now };
        let moved = false;
        if (parentId !== undefined && parentId !== existing.parentId) {
          let parent: Task | null = null;
          if (parentId !== null) {
            const [found, above] = await Promise.all([
              r.tasks.findById(parentId),
              r.tasks.ancestorIds(parentId),
            ]);
            if (found?.projectId !== existing.projectId) {
              throw new InvalidInputError(`Parent ${parentId} is not a task of this project`);
            }
            if (parentId === id || above.includes(id)) {
              throw new ConflictError('task', id, 'a task cannot go under itself');
            }
            parent = found;
          }
          const [maxRank, project] = await Promise.all([
            rank === undefined ? r.tasks.maxRank(existing.projectId, parentId) : null,
            r.projects.findById(existing.projectId),
          ]);
          const place = await placement(r, task, parent, project?.taskKey ?? '');
          task = { ...task, ...place, parentId, rank: rank ?? (maxRank ?? 0) + 1 };
          moved = true;
          await journal(
            r,
            out,
            task,
            actor,
            'parent_changed',
            { from: existing.parentId, to: parentId },
            now,
          );
        } else if (rank !== undefined) {
          task = { ...task, rank };
        }
        await r.tasks.update(task);
        upserted(out, task);
        if (moved) {
          const project = await r.projects.findById(task.projectId);
          const before = new Map([[task.id, pathOf(existing)]]);
          await repathBelow(r, out, task, before, project?.taskKey ?? '', now);
        }
        return task;
      }),

    /**
     * Changes the task's title, brief (its first note card, made when it has none) and whether it
     * starts once its dependencies are done. The brief changes only until the task's first
     * session starts; after that its requester steers the session with messages. A session
     * changes only tasks its own task requested; a chat retitles the tasks it created. A changed title or brief is a `brief_changed`
     * journal line with id `changeId`; the same `changeId` again changes nothing. The owner's
     * brief always counts as changed: the brief note's own saves may have stored its text
     * already.
     */
    changeBrief: (
      id: TaskId,
      input: BriefChange,
      actor: Actor,
      context: Record<string, unknown> = {},
    ): Promise<{ task: Task; brief: NoteItem | null; changed: boolean }> =>
      commit(async (r, out) => {
        const [existing, session, done, current, sessions, ancestors] = await Promise.all([
          mustFind(r, id),
          sessionOf(r, actor),
          r.taskEvents.findById(input.changeId),
          briefOf(r, id),
          input.brief === undefined &&
          input.sessionModel === undefined &&
          input.sessionEffort === undefined
            ? []
            : r.agents.listByTasks([id]),
          isSession(actor) ? r.tasks.ancestorIds(id) : ([] as TaskId[]),
        ]);
        if (done) {
          if (done.taskId !== id) {
            throw new ConflictError('task', id, 'change id already used for another task');
          }
          return { task: existing, brief: current, changed: false };
        }
        if (isSession(actor)) {
          const chatRetitle =
            session?.taskId === null &&
            existing.createdBy === actor &&
            input.brief === undefined &&
            input.startWhenReady === undefined &&
            input.sessionModel === undefined &&
            input.sessionEffort === undefined;
          // A session queues the start of a task it created, whatever its own task.
          const queuesOwn =
            existing.createdBy === actor &&
            input.startWhenReady === true &&
            input.title === undefined &&
            input.brief === undefined &&
            input.sessionModel === undefined &&
            input.sessionEffort === undefined;
          const own = session?.taskId ?? null;
          const steers = own !== null && (own === existing.requesterId || ancestors.includes(own));
          if (!steers && !chatRetitle && !queuesOwn) {
            throw new InvalidInputError(
              'Only a task above this one, or the task that requested it, changes its brief',
            );
          }
          if (existing.lifecycle !== 'open') {
            throw new InvalidInputError(`Task ${id} is closed`);
          }
        }
        if (sessions.length > 0) {
          throw new InvalidInputError(
            input.brief === undefined
              ? `Task ${id} has started; the model and effort of its first session no longer change`
              : `Task ${id} has started; its brief no longer changes`,
          );
        }
        const now = clock.now();
        const title =
          input.title !== undefined && input.title !== existing.title ? input.title : undefined;
        const text =
          input.brief !== undefined &&
          (actor === 'owner' || input.brief !== (current?.data.text ?? ''))
            ? input.brief
            : undefined;
        const sessionModel =
          input.sessionModel !== undefined && input.sessionModel !== existing.sessionModel
            ? input.sessionModel
            : undefined;
        const sessionEffort =
          input.sessionEffort !== undefined && input.sessionEffort !== existing.sessionEffort
            ? input.sessionEffort
            : undefined;
        let task = existing;
        if (
          title !== undefined ||
          input.startWhenReady !== undefined ||
          sessionModel !== undefined ||
          sessionEffort !== undefined
        ) {
          task = {
            ...existing,
            ...(title !== undefined && { title }),
            ...(input.startWhenReady !== undefined && { startWhenReady: input.startWhenReady }),
            ...(sessionModel !== undefined && { sessionModel }),
            ...(sessionEffort !== undefined && { sessionEffort }),
            updatedAt: now,
          };
          await r.tasks.update(task);
          upserted(out, task);
        }
        let brief = current;
        if (text !== undefined) {
          if (current) {
            brief = { ...current, data: { ...current.data, text }, updatedAt: now };
            await r.items.update(brief);
          } else {
            const board = await r.boards.findByProject(existing.projectId);
            if (!board) throw new NotFoundError('project', existing.projectId);
            brief = {
              id: newItemId(),
              boardId: board.id,
              kind: 'note',
              x: 0,
              y: 0,
              ...ITEM_KIND_SPECS.note.defaultSize,
              z: nextZ((await r.items.maxZ(board.id)) ?? null),
              data: { text, color: NOTE_DEFAULT_DATA.color },
              taskId: id,
              pinned: false,
              sourceSessionId: session?.id ?? null,
              supersedesId: null,
              createdAt: now,
              updatedAt: now,
            };
            await r.items.insert(brief);
          }
          out.push({
            projectId: existing.projectId,
            event: { type: 'card.upserted', item: brief },
          });
        }
        const changed =
          title !== undefined ||
          text !== undefined ||
          sessionModel !== undefined ||
          sessionEffort !== undefined;
        if (changed) {
          const event: TaskEvent = {
            id: input.changeId,
            taskId: id,
            at: now,
            actor,
            type: 'brief_changed',
            payload: {
              ...context,
              ...(title !== undefined && { title }),
              ...(text !== undefined && { brief: text, briefItemId: brief?.id ?? null }),
              ...(sessionModel !== undefined && { model: sessionModel }),
              ...(sessionEffort !== undefined && { effort: sessionEffort }),
            },
          };
          await r.taskEvents.insert(event);
          out.push({ projectId: existing.projectId, event: { type: 'task.event', event } });
        }
        return { task, brief, changed };
      }),

    /**
     * Replaces the task's dependencies (absolute). One that would close a loop is a conflict.
     * Each added or removed dependency is a journal line, which clients apply.
     */
    setDependencies: (
      id: TaskId,
      dependsOn: readonly TaskId[],
      actor: Actor,
    ): Promise<TaskDependency[]> =>
      commit(async (r, out) => {
        const wanted = [...new Set(dependsOn)];
        const [task, targets, current] = await Promise.all([
          mustFind(r, id),
          r.tasks.findByIds(wanted),
          r.taskDependencies.listByTasks([id]),
        ]);
        if (targets.length !== wanted.length) {
          throw new InvalidInputError('A dependency is not a task');
        }
        const before = new Map(current.map((d) => [d.dependsOnId, d]));
        const added = wanted.filter((d) => !before.has(d));
        const removed = current.filter((d) => !wanted.includes(d.dependsOnId));
        if (added.length === 0 && removed.length === 0) return current;
        if (await dependencyCycle(id, added, (ids) => r.taskDependencies.listByTasks(ids))) {
          throw new ConflictError('task', id, 'the dependencies would form a loop');
        }
        const now = clock.now();
        const next = wanted.map(
          (dependsOnId) => before.get(dependsOnId) ?? { taskId: id, dependsOnId, createdAt: now },
        );
        await r.taskDependencies.replace(id, next);
        for (const dependsOnId of added) {
          await journal(r, out, task, actor, 'dependency_added', { dependsOnId }, now);
        }
        for (const d of removed) {
          await journal(
            r,
            out,
            task,
            actor,
            'dependency_removed',
            { dependsOnId: d.dependsOnId },
            now,
          );
        }
        return next;
      }),

    /**
     * Closes the task, or puts it to the owner for Review (see `decideClose`). The owner closes
     * any task; a session closes its own task, one below it at any depth, or one its task
     * requested; a chat (a session with no task) closes the tasks it created. A closed task leaves
     * the owner's board.
     */
    closeTask: (id: TaskId, input: CloseTaskInput, actor: Actor): Promise<Task> =>
      commit(async (r, out) => {
        const [task, session, descendants, ancestors] = await Promise.all([
          mustFind(r, id),
          sessionOf(r, actor),
          r.tasks.descendantIds(id),
          isSession(actor) ? r.tasks.ancestorIds(id) : ([] as TaskId[]),
        ]);
        if (isSession(actor)) {
          const own = session?.taskId ?? null;
          const mayClose =
            session !== undefined &&
            (own === null
              ? task.createdBy === actor
              : own === task.id || own === task.requesterId || ancestors.includes(own));
          if (!mayClose) {
            throw new InvalidInputError(
              'A session closes only its own task, one below it, or one its task requested; a chat, the tasks it created',
            );
          }
        }
        const [below, cards] = await Promise.all([
          r.tasks.findByIds(descendants),
          r.items.listByTasks([id, ...descendants]),
        ]);
        const decision = decideClose({
          task,
          outcome: input.outcome,
          summary: input.summary,
          evidence: input.evidence,
          byOwner: actor === 'owner',
          openDescendants: below.filter((t) => t.lifecycle === 'open').length,
          cardKinds: new Map(cards.map((c) => [c.id, c.kind])),
        });
        if (decision === 'unchanged') return task;
        const now = clock.now();
        let next: Task;
        if (decision === 'review') {
          next = {
            ...task,
            review: {
              outcome: input.outcome,
              summary: input.summary,
              evidence: input.evidence,
              requestedBy: actor,
              requestedAt: now,
            },
            updatedAt: now,
          };
          await journal(r, out, next, actor, 'review_requested', { outcome: input.outcome }, now);
        } else {
          next = {
            ...task,
            lifecycle: input.outcome,
            closedBy: actor,
            closedAt: now,
            closeSummary: input.summary,
            closeEvidence: input.evidence,
            review: null,
            updatedAt: now,
          };
          await journal(
            r,
            out,
            next,
            actor,
            'lifecycle_changed',
            { from: task.lifecycle, to: input.outcome, summary: input.summary },
            now,
          );
          // Only the owner gets here with open sub-tasks: they close with the task.
          const open = below.filter((t) => t.lifecycle === 'open');
          if (open.length > 0) {
            const project = await r.projects.findById(task.projectId);
            const summary = `Closed with ${taskKey(project?.taskKey ?? '', task)}`;
            for (const child of open) {
              const closed: Task = {
                ...child,
                lifecycle: input.outcome,
                closedBy: actor,
                closedAt: now,
                closeSummary: summary,
                closeEvidence: [],
                review: null,
                updatedAt: now,
              };
              await r.tasks.update(closed);
              upserted(out, closed);
              await journal(
                r,
                out,
                closed,
                actor,
                'lifecycle_changed',
                { from: 'open', to: input.outcome, summary, closedWith: id },
                now,
              );
            }
          }
          await leaveBoard(r, out, [id, ...open.map((t) => t.id)]);
        }
        await r.tasks.update(next);
        upserted(out, next);
        return next;
      }),

    /**
     * Merges task `sourceId` into `targetId`, of the same project, both open: the source's
     * sessions, cards, asks, journal, sub-tasks and dependencies move to the target, its key
     * becomes one of the target's aliases, and it closes as dropped, `mergedInto` the target. A
     * target below the source first takes the source's place in the tree. A session merges
     * only a task it may close (`closeTask`) or a task above its own into its own, and only the
     * owner one the owner reviews.
     *
     * The source's chats become chats of the target. `stop` lists the source's busy sessions but
     * the caller's, which the caller stops. Merging again into the same target changes nothing
     * and lists them again.
     */
    mergeTask: (
      sourceId: TaskId,
      targetId: TaskId,
      actor: Actor,
    ): Promise<{ task: Task; merged: Task; stop: AgentId[] }> =>
      commit(async (r, out) => {
        if (sourceId === targetId) throw new InvalidInputError('A task cannot merge into itself');
        const [source, target, session] = await Promise.all([
          mustFind(r, sourceId),
          mustFind(r, targetId),
          sessionOf(r, actor),
        ]);
        if (isSession(actor)) {
          const own = session?.taskId ?? null;
          const allowed =
            own !== null &&
            (source.id === own ||
              source.requesterId === own ||
              (await r.tasks.ancestorIds(source.id)).includes(own) ||
              // A handoff chain the conversion made into parent and child: the parent merges
              // into the session's own task.
              (target.id === own && (await r.tasks.ancestorIds(own)).includes(source.id)));
          if (!allowed) {
            throw new InvalidInputError(
              'A session merges only its own task, one its task requested, one below it, or one above it into its own',
            );
          }
        }
        if (source.ownerReview && actor !== 'owner') {
          throw new InvalidInputError('The owner reviews this task; only the owner merges it');
        }
        if (source.mergedInto === target.id) {
          return { task: target, merged: source, stop: await stopAgain(r, source, target, actor) };
        }
        if (source.mergedInto !== null) {
          throw new ConflictError('task', source.id, 'it was merged into another task');
        }
        if (source.projectId !== target.projectId) {
          throw new InvalidInputError('Tasks merge only within one project');
        }
        for (const task of [source, target]) {
          if (task.lifecycle !== 'open') throw new InvalidInputError(`Task ${task.id} is closed`);
        }
        const [project, aboveTarget, children, requested, sourceOut, targetOut, sourceIn] =
          await Promise.all([
            r.projects.findById(source.projectId),
            r.tasks.ancestorIds(target.id),
            r.tasks.listChildren([source.id]),
            r.tasks.listRequestedBy([source.id]),
            r.taskDependencies.listByTasks([source.id]),
            r.taskDependencies.listByTasks([target.id]),
            r.taskDependencies.listDependents([source.id]),
          ]);
        const dependents = unique(sourceIn.map((d) => d.taskId)).filter(
          (id) => id !== source.id && id !== target.id,
        );
        const [sessions, cards, asks, slots, dependentsOut, dependentTasks, targetNotes, maxRank] =
          await Promise.all([
            r.agents.listByTasks([source.id, target.id]),
            r.items.listByTasks([source.id]),
            r.asks.listByTasks([source.id], false),
            r.boardSlots.list(),
            r.taskDependencies.listByTasks(dependents),
            // Dependents may be in other projects.
            r.tasks.findByIds(dependents),
            r.items.listByTasks([target.id], ['note']),
            r.tasks.maxRank(target.projectId, target.id),
          ]);
        const now = clock.now();
        const projectKey = project?.taskKey ?? '';
        const sourceKey = taskKey(projectKey, source);
        const takesPlace = aboveTarget.includes(source.id) && target.parentId !== source.parentId;
        // A target that takes the source's place gets a key there.
        const place = takesPlace
          ? await placement(
              r,
              target,
              source.parentId === null ? null : await mustFind(r, source.parentId),
              projectKey,
            )
          : target;
        const targetKey = taskKey(projectKey, place);

        // The journal moves first: the lines written below belong where they are written.
        await r.taskEvents.moveToTask(source.id, target.id);

        // The target: a target below the source takes the source's place in the tree.
        const requesterId =
          target.requesterId === source.id ? source.requesterId : target.requesterId;
        let next: Task = {
          ...target,
          number: place.number,
          path: place.path,
          aliases: unique([sourceKey, ...place.aliases, ...source.aliases])
            .filter((alias) => alias !== targetKey)
            .slice(0, TASK_LABELS_MAX),
          labels: unique([...target.labels, ...source.labels]).slice(0, TASK_LABELS_MAX),
          starred: target.starred || source.starred,
          ownerReview: target.ownerReview || source.ownerReview,
          requesterId: requesterId === target.id ? null : requesterId,
          state: target.state === '' ? source.state : target.state,
          lastTurn: target.lastTurn ?? source.lastTurn,
          updatedAt: now,
        };
        if (takesPlace) {
          next = { ...next, parentId: source.parentId, rank: source.rank };
          await journal(
            r,
            out,
            next,
            actor,
            'parent_changed',
            { from: target.parentId, to: source.parentId },
            now,
          );
        }

        // Sub-tasks, after the target's own, and the tasks the source's sessions created follow
        // it to the target.
        const moved = new Map<TaskId, Task>();
        let rank = maxRank ?? 0;
        for (const task of [...children, ...requested]) {
          if (task.id === target.id) continue;
          const known = moved.get(task.id) ?? task;
          const child = known.parentId === source.id;
          moved.set(task.id, {
            ...known,
            ...(child && (await placement(r, known, next, projectKey))),
            parentId: child ? target.id : known.parentId,
            rank: child ? ++rank : known.rank,
            requesterId: known.requesterId === source.id ? target.id : known.requesterId,
            updatedAt: now,
          });
        }
        const childIds = new Set(children.map((c) => c.id));
        for (const task of moved.values()) {
          await r.tasks.update(task);
          upserted(out, task);
          if (childIds.has(task.id)) {
            await journal(
              r,
              out,
              task,
              actor,
              'parent_changed',
              { from: source.id, to: target.id },
              now,
            );
          }
        }

        // Dependencies: the target waits for what either waited for; who waited for the source
        // waits for the target. A task never waits for itself.
        const outIds = unique([
          ...targetOut.map((d) => d.dependsOnId),
          ...sourceOut.map((d) => d.dependsOnId),
        ]).filter((id) => id !== source.id && id !== target.id);
        const outEdges = outIds.map(
          (dependsOnId) =>
            targetOut.find((d) => d.dependsOnId === dependsOnId) ??
            sourceOut.find((d) => d.dependsOnId === dependsOnId) ?? {
              taskId: target.id,
              dependsOnId,
              createdAt: now,
            },
        );
        await r.taskDependencies.replace(
          target.id,
          outEdges.map((d) => ({ ...d, taskId: target.id })),
        );
        await r.taskDependencies.replace(source.id, []);
        for (const d of targetOut) {
          if (!outIds.includes(d.dependsOnId)) {
            await journal(
              r,
              out,
              target,
              actor,
              'dependency_removed',
              { dependsOnId: d.dependsOnId },
              now,
            );
          }
        }
        for (const dependsOnId of outIds) {
          if (!targetOut.some((d) => d.dependsOnId === dependsOnId)) {
            await journal(r, out, target, actor, 'dependency_added', { dependsOnId }, now);
          }
        }
        for (const d of sourceOut) {
          await journal(
            r,
            out,
            source,
            actor,
            'dependency_removed',
            { dependsOnId: d.dependsOnId },
            now,
          );
        }
        for (const id of dependents) {
          const current = dependentsOut.filter((d) => d.taskId === id);
          const kept = current.filter((d) => d.dependsOnId !== source.id);
          const had = kept.some((d) => d.dependsOnId === target.id);
          const was = current.find((d) => d.dependsOnId === source.id);
          await r.taskDependencies.replace(
            id,
            had || !was ? kept : [...kept, { ...was, dependsOnId: target.id }],
          );
          const dependent = {
            id,
            projectId: dependentTasks.find((t) => t.id === id)?.projectId ?? source.projectId,
          };
          await journal(
            r,
            out,
            dependent,
            actor,
            'dependency_removed',
            { dependsOnId: source.id },
            now,
          );
          if (!had) {
            await journal(
              r,
              out,
              dependent,
              actor,
              'dependency_added',
              { dependsOnId: target.id },
              now,
            );
          }
        }
        if (
          await dependencyCycle(target.id, outIds, (ids) => r.taskDependencies.listByTasks(ids))
        ) {
          throw new ConflictError('task', target.id, 'the merged dependencies would form a loop');
        }

        // Sessions: the source's join the target; its busy ones stop.
        const sourceSessions = sessions.filter((s) => s.taskId === source.id);
        await r.agents.moveToTask(source.id, target.id, now);
        for (const s of sourceSessions) {
          const agent: Agent = { ...s, taskId: target.id, updatedAt: now };
          out.push({ projectId: source.projectId, event: { type: 'agent.upserted', agent } });
        }
        const stop = sourceSessions.filter((s) => isBusy(s) && s.id !== actor).map((s) => s.id);

        // Cards. The target's brief is its first note: the source's notes go after it.
        const briefAt = targetNotes[0]?.createdAt;
        const createdAt = new Map<ItemId, Timestamp>();
        if (briefAt !== undefined) {
          for (const card of cards) {
            if (card.kind !== 'note' || card.createdAt > briefAt) continue;
            const at = Date.parse(briefAt) + createdAt.size + 1;
            createdAt.set(card.id, new Date(at).toISOString() as Timestamp);
          }
          await r.items.setCreatedAt(createdAt);
        }
        await r.items.moveToTask(source.id, target.id, now);
        for (const card of cards) {
          const item = {
            ...card,
            taskId: target.id,
            createdAt: createdAt.get(card.id) ?? card.createdAt,
            updatedAt: now,
          };
          out.push({ projectId: source.projectId, event: { type: 'card.upserted', item } });
        }
        await r.asks.moveToTask(source.id, target.id, now);
        for (const ask of asks) {
          out.push({
            projectId: source.projectId,
            event: { type: 'ask.upserted', ask: { ...ask, taskId: target.id, updatedAt: now } },
          });
        }

        // The board: the target takes the source's slot, unless it has one of its own.
        const isTask = (s: BoardSlot, id: TaskId): boolean =>
          s.ref.kind === 'task' && s.ref.id === id;
        if (slots.some((s) => isTask(s, source.id))) {
          const pinned = slots.some((s) => isTask(s, target.id));
          const board = slots.flatMap((s): BoardSlot[] => {
            if (!isTask(s, source.id)) return [s];
            return pinned ? [] : [{ ...s, ref: { kind: 'task', id: target.id } }];
          });
          await r.boardSlots.replaceAll(board);
          out.push({ board: { type: 'board.slots', slots: board } });
        }

        const summary = `Merged into ${targetKey}`;
        const merged: Task = {
          ...source,
          lifecycle: 'dropped',
          closedBy: actor,
          closedAt: now,
          closeSummary: summary,
          closeEvidence: [],
          review: null,
          mergedInto: target.id,
          updatedAt: now,
        };
        await r.tasks.update(merged);
        upserted(out, merged);
        await journal(
          r,
          out,
          merged,
          actor,
          'lifecycle_changed',
          { from: source.lifecycle, to: 'dropped', summary, mergedInto: target.id },
          now,
        );
        await r.tasks.update(next);
        upserted(out, next);
        const before = new Map(
          [target, ...children].map((t): [TaskId, string] => [t.id, pathOf(t)]),
        );
        await repathBelow(r, out, next, before, projectKey, now);
        await journal(
          r,
          out,
          next,
          actor,
          'merged',
          {
            from: source.id,
            key: sourceKey,
            title: source.title,
            sessions: sourceSessions.map((s) => s.id),
          },
          now,
        );
        return { task: next, merged, stop };
      }),

    /** Opens a closed task again, or takes a task out of Review; the comment is journalled. */
    reopenTask: (id: TaskId, comment: string, actor: Actor): Promise<Task> =>
      commit(async (r, out) => {
        const task = await mustFind(r, id);
        if (task.lifecycle === 'open' && task.review === null) return task;
        const now = clock.now();
        const next: Task = {
          ...task,
          lifecycle: 'open',
          closedBy: null,
          closedAt: null,
          closeSummary: null,
          closeEvidence: [],
          review: null,
          stall: null,
          // Open again, it is a task of its own: its links lead to it.
          mergedInto: null,
          updatedAt: now,
        };
        await r.tasks.update(next);
        upserted(out, next);
        await journal(
          r,
          out,
          next,
          actor,
          'lifecycle_changed',
          { from: task.lifecycle, to: 'open', comment },
          now,
        );
        return next;
      }),

    /** The owner opened the task now. */
    markSeen: (id: TaskId): Promise<Task> =>
      commit(async (r, out) => {
        const now = clock.now();
        const task: Task = { ...(await mustFind(r, id)), seenAt: now, updatedAt: now };
        await r.tasks.update(task);
        upserted(out, task);
        return task;
      }),

    /**
     * The agent host records how a turn ended and whether the task stalled; a turn end given
     * without a stall clears the task's stall; a report also rewrites the state. Undefined
     * fields stay as they are.
     */
    recordTurn: (
      id: TaskId,
      fields: {
        lastTurn?: TaskTurn | null | undefined;
        stall?: TaskStall | null | undefined;
        state?: string | undefined;
      },
    ): Promise<Task> =>
      commit(async (r, out) => {
        const existing = await mustFind(r, id);
        const changed = Object.fromEntries(
          Object.entries(fields).filter(([, value]) => value !== undefined),
        ) as Partial<Task>;
        // A turn that ended (with no stall given) means the task is no longer stalled.
        const stall =
          fields.lastTurn !== undefined && fields.stall === undefined ? null : existing.stall;
        const task: Task = { ...existing, stall, ...changed, updatedAt: clock.now() };
        await r.tasks.update(task);
        upserted(out, task);
        return task;
      }),

    /** Adds a line to the task's journal. */
    appendJournal: (
      id: TaskId,
      actor: Actor,
      type: TaskEventType,
      payload: Record<string, unknown>,
    ): Promise<TaskEvent> =>
      commit(async (r, out) =>
        journal(r, out, await mustFind(r, id), actor, type, payload, clock.now()),
      ),

    /** Idempotent on the ask id. Permission approvals always go to the owner. */
    /** `context` goes into the journal line, e.g. the asking turn's message hops. */
    openAsk: (
      input: OpenAskInput,
      actor: Actor,
      context: Record<string, unknown> = {},
    ): Promise<{ ask: Ask; created: boolean }> =>
      commit(async (r, out) => {
        const [existing, task] = await Promise.all([
          r.asks.findById(input.id),
          r.tasks.findById(input.taskId),
        ]);
        if (existing) {
          if (existing.taskId !== input.taskId) {
            throw new ConflictError('ask', input.id, 'id already used on another task');
          }
          return { ask: existing, created: false };
        }
        if (!task) throw new NotFoundError('task', input.taskId);
        if (task.lifecycle !== 'open') {
          throw new InvalidInputError(`Task ${task.id} is closed`);
        }
        if (new Set(input.options.map((o) => o.id)).size !== input.options.length) {
          throw new InvalidInputError('Option ids must be unique');
        }
        if (input.sessionId !== null) {
          const asker = await r.agents.findById(input.sessionId);
          if (asker?.taskId !== task.id) {
            throw new InvalidInputError(`Agent ${input.sessionId} is not a session of this task`);
          }
        }
        if (
          input.defaultOptionId !== null &&
          !input.options.some((o) => o.id === input.defaultOptionId)
        ) {
          throw new InvalidInputError('The default is not one of the options');
        }
        const audience =
          task.requesterId === null || input.kind === 'approval'
            ? 'owner'
            : (input.audience ?? 'requester');
        const now = clock.now();
        const ask: Ask = {
          id: input.id,
          taskId: input.taskId,
          sessionId: input.sessionId,
          kind: input.kind,
          text: input.text,
          options: input.options,
          defaultOptionId: input.defaultOptionId,
          blocking: input.blocking,
          whileWaiting: input.whileWaiting,
          audience,
          answer: null,
          answeredBy: null,
          answeredAt: null,
          escalation: null,
          createdAt: now,
          updatedAt: now,
        };
        await r.asks.insert(ask);
        out.push({ projectId: task.projectId, event: { type: 'ask.upserted', ask } });
        await journal(
          r,
          out,
          task,
          actor,
          'ask_opened',
          { ...context, askId: ask.id, kind: ask.kind, blocking: ask.blocking, audience },
          now,
        );
        return { ask, created: true };
      }),

    /**
     * The owner answers any ask; a session answers asks to its task from the tasks it
     * requested. The same answer again changes nothing; a different one is a conflict.
     */
    answerAsk: (
      id: AskId,
      answer: AskAnswer,
      actor: Actor,
      context: Record<string, unknown> = {},
    ): Promise<Ask> =>
      commit(async (r, out) => {
        const existing = await r.asks.findById(id);
        if (!existing) throw new NotFoundError('ask', id);
        if (existing.answer) {
          if (sameAnswer(existing.answer, answer)) return existing;
          throw new ConflictError('ask', id, 'already answered');
        }
        const [task, session] = await Promise.all([
          mustFind(r, existing.taskId),
          sessionOf(r, actor),
        ]);
        if (isSession(actor)) {
          if (
            existing.audience !== 'requester' ||
            task.requesterId === null ||
            session?.taskId !== task.requesterId
          ) {
            throw new InvalidInputError('Only the requesting task answers this ask');
          }
        }
        if (answer.optionId !== null && !existing.options.some((o) => o.id === answer.optionId)) {
          throw new InvalidInputError(`Ask ${id} has no option ${answer.optionId}`);
        }
        const now = clock.now();
        const ask: Ask = {
          ...existing,
          answer,
          answeredBy: actor,
          answeredAt: now,
          updatedAt: now,
        };
        await r.asks.update(ask);
        out.push({ projectId: task.projectId, event: { type: 'ask.upserted', ask } });
        await journal(
          r,
          out,
          task,
          actor,
          'ask_answered',
          { ...context, askId: id, ...answer },
          now,
        );
        return ask;
      }),

    /** The requester passes an ask up to the owner. Escalating again changes nothing. */
    escalateAsk: (id: AskId, note: string, actor: Actor): Promise<Ask> =>
      commit(async (r, out) => {
        const existing = await r.asks.findById(id);
        if (!existing) throw new NotFoundError('ask', id);
        if (existing.audience === 'owner') return existing;
        if (existing.answer) throw new ConflictError('ask', id, 'already answered');
        const [task, session] = await Promise.all([
          mustFind(r, existing.taskId),
          sessionOf(r, actor),
        ]);
        if (isSession(actor) && session?.taskId !== task.requesterId) {
          throw new InvalidInputError('Only the requesting task escalates this ask');
        }
        const now = clock.now();
        const ask: Ask = {
          ...existing,
          audience: 'owner',
          escalation: { note, by: actor, at: now },
          updatedAt: now,
        };
        await r.asks.update(ask);
        out.push({ projectId: task.projectId, event: { type: 'ask.upserted', ask } });
        await journal(r, out, task, actor, 'ask_escalated', { askId: id, note }, now);
        return ask;
      }),
  };
};

export type TaskUseCases = ReturnType<typeof makeTaskUseCases>;
