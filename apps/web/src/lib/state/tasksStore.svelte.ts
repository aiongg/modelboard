import {
  byRecentActivity,
  isTaskUnread,
  newItemId,
  newTaskId,
  type AgentId,
  type CloseTaskInput,
  type FeedAgent,
  type MachineId,
  type ProjectId,
  type Task,
  type TaskBriefExcerpt,
  type TaskDetailResponse,
  type TaskEvent,
  type TaskFeedMessage,
  type TaskId,
  type TaskStatus,
  type Timestamp,
  type UpdateTaskPatch,
} from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { nowTimestamp } from '../core/clock.ts';
import type { Loadable } from '../core/loadable.ts';
import { NOT_LOADED } from '../core/loadable.ts';
import {
  chatStatus,
  EMPTY_FEED,
  reduceFeed,
  taskStatus,
  withAgent,
  withTask,
  type FeedState,
  type StatusSources,
} from '../core/taskFeed.ts';
import { withTaskWrites } from '../core/taskWrites.ts';
import { errorMessage } from '../ports/errors.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { TaskGateway } from '../ports/taskGateway.ts';
import type { AsksStore } from './asksStore.svelte.ts';
import type { PendingWrites } from './pendingWrites.svelte.ts';

/** How many "last opened here" times the device keeps. */
const OPENED_MAX = 300;

export interface TasksStoreDeps {
  readonly gateway: TaskGateway;
  readonly writes: PendingWrites;
  readonly asks: AsksStore;
  /** The machine a project lives on (null: this instance). */
  readonly machineOf: (projectId: ProjectId) => MachineId | null;
  /** When each task or chat was last opened on this device, by `navKey`. */
  readonly opened: KeyedStorage<Timestamp>;
}

/** A task or chat, as the side nav and the board name them. */
export const navKey = (kind: 'task' | 'chat', id: string): string => `${kind}:${id}`;

/**
 * Every project's open tasks and recent chats on this instance and each machine, from their
 * task feeds, with the owner's writes shown before the server confirms them. Statuses derive
 * from the tasks' sessions, asks, dependencies and sub-tasks.
 */
export class TasksStore {
  readonly #feeds = new SvelteMap<MachineId | null, FeedState>();
  readonly #details = new SvelteMap<TaskId, TaskDetailResponse>();
  readonly #opened = new SvelteMap<string, Timestamp>();
  readonly #deps: TasksStoreDeps;

  /** Closed tasks of every instance, newest closure first, once `loadClosed` ran. */
  closed = $state.raw<Loadable<readonly Task[]>>(NOT_LOADED);

  readonly #merged = $derived.by(() => {
    const tasks = new Map<TaskId, Task>();
    const agents = new Map<AgentId, FeedAgent>();
    const briefs = new Map<TaskId, TaskBriefExcerpt>();
    const dependsOn = new Map<TaskId, TaskId[]>();
    for (const feed of this.#feeds.values()) {
      for (const [id, task] of feed.tasks) tasks.set(id, task);
      for (const [id, agent] of feed.agents) agents.set(id, agent);
      for (const [id, brief] of feed.briefs) briefs.set(id, brief);
      for (const d of feed.dependencies) {
        const list = dependsOn.get(d.taskId);
        if (list) list.push(d.dependsOnId);
        else dependsOn.set(d.taskId, [d.dependsOnId]);
      }
    }
    return { tasks, agents, briefs, dependsOn };
  });

  /** Every known task with the owner's pending writes applied, drafts included. */
  readonly #shown = $derived.by(() => {
    const writes = this.#deps.writes.pending;
    const ids = new Set<TaskId>(this.#merged.tasks.keys());
    for (const w of writes) if (w.kind === 'create') ids.add(w.input.id);
    const shown = new Map<TaskId, Task>();
    for (const id of ids) {
      const task = withTaskWrites(this.#merged.tasks.get(id), id, writes);
      if (task) shown.set(id, task);
    }
    return shown;
  });

  /** Open tasks of every project. */
  readonly open = $derived([...this.#shown.values()].filter((t) => t.lifecycle === 'open'));

  readonly #sessions = $derived.by(() => {
    const byTask = new Map<TaskId, FeedAgent[]>();
    for (const agent of this.#merged.agents.values()) {
      if (agent.taskId === null) continue;
      const list = byTask.get(agent.taskId);
      if (list) list.push(agent);
      else byTask.set(agent.taskId, [agent]);
    }
    return byTask;
  });

  readonly #openChildren = $derived.by(() => {
    const counts = new Map<TaskId, number>();
    for (const task of this.open) {
      if (task.parentId !== null) counts.set(task.parentId, (counts.get(task.parentId) ?? 0) + 1);
    }
    return counts;
  });

  /** Chats (agents without a task), newest activity first. */
  readonly chats = $derived(
    byRecentActivity([...this.#merged.agents.values()].filter((a) => a.taskId === null)),
  );

  readonly #sources: StatusSources = {
    sessionsOf: (id) => this.#sessions.get(id) ?? [],
    openAsksOf: (id) => this.#deps.asks.openFor(id),
    dependsOn: (id) => this.#merged.dependsOn.get(id) ?? [],
    isClosed: (id) => {
      const task = this.#shown.get(id);
      return task !== undefined && task.lifecycle !== 'open';
    },
    openChildren: (id) => this.#openChildren.get(id) ?? 0,
  };

  constructor(deps: TasksStoreDeps) {
    this.#deps = deps;
    for (const [key, at] of deps.opened.loadAll()) this.#opened.set(key, at);
  }

  /** Whether `machine`'s feed (null: this instance) has sent its first snapshot. */
  loaded(machine: MachineId | null = null): boolean {
    return this.#feeds.has(machine);
  }

  task(id: TaskId): Task | undefined {
    return this.#shown.get(id);
  }

  agent(id: AgentId): FeedAgent | undefined {
    return this.#merged.agents.get(id);
  }

  sessionsOf(id: TaskId): readonly FeedAgent[] {
    return this.#sources.sessionsOf(id);
  }

  /** The task's newest session: the one its chat shows. */
  liveSession(id: TaskId): FeedAgent | undefined {
    return this.sessionsOf(id).reduce<FeedAgent | undefined>(
      (latest, s) => (latest === undefined || s.createdAt > latest.createdAt ? s : latest),
      undefined,
    );
  }

  brief(id: TaskId): TaskBriefExcerpt | undefined {
    return this.#merged.briefs.get(id);
  }

  openChildren(id: TaskId): number {
    return this.#sources.openChildren(id);
  }

  status(task: Task): TaskStatus {
    return taskStatus(task, this.#sources);
  }

  chatStatus(agent: FeedAgent): TaskStatus {
    return chatStatus(agent);
  }

  /** When the task or chat was last opened on this device. */
  openedAt(key: string): Timestamp | null {
    return this.#opened.get(key) ?? null;
  }

  markOpened(key: string): void {
    const at = nowTimestamp();
    this.#opened.delete(key);
    this.#opened.set(key, at);
    this.#deps.opened.save(key, at);
    if (this.#opened.size <= OPENED_MAX) return;
    const oldest = [...this.#opened].sort(([, a], [, b]) => a.localeCompare(b));
    for (const [old] of oldest.slice(0, this.#opened.size - OPENED_MAX)) {
      this.#opened.delete(old);
      this.#deps.opened.remove(old);
    }
  }

  /** The task view's data, once `loadDetail` answered. */
  detail(id: TaskId): TaskDetailResponse | undefined {
    return this.#details.get(id);
  }

  async loadDetail(id: TaskId): Promise<void> {
    const detail = await this.#deps.gateway.getTask(id);
    this.#details.set(id, detail);
    this.applyTask(detail.task);
  }

  /** Closed tasks of this instance and each of `machines`, newest closure first. */
  async loadClosed(machines: readonly MachineId[]): Promise<void> {
    this.closed = { ...this.closed, loading: true };
    try {
      const lists = await Promise.all(
        [null, ...machines].map((m) => this.#deps.gateway.listClosed(m).catch(() => [])),
      );
      const tasks = lists.flat().sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''));
      this.closed = { data: tasks, loading: false, error: null };
    } catch (error) {
      this.closed = { ...this.closed, loading: false, error: errorMessage(error) };
    }
  }

  /**
   * Creates a to-do in `projectId`; it shows at once. `brief` becomes its first note card.
   * Returns its id.
   */
  create(projectId: ProjectId, title: string, brief = ''): TaskId {
    const id = newTaskId();
    const input =
      brief.trim() === '' ? { id, title } : { id, title, brief, briefItemId: newItemId() };
    this.#deps.writes.push({ kind: 'create', projectId, input, at: nowTimestamp() });
    return id;
  }

  update(id: TaskId, patch: UpdateTaskPatch): void {
    this.#deps.writes.push({ kind: 'update', taskId: id, patch });
  }

  close(id: TaskId, input: CloseTaskInput): void {
    this.#deps.writes.push({ kind: 'close', taskId: id, input, at: nowTimestamp() });
  }

  reopen(id: TaskId, comment: string): void {
    this.#deps.writes.push({ kind: 'reopen', taskId: id, comment });
    const closed = this.closed.data;
    if (closed) this.closed = { ...this.closed, data: closed.filter((t) => t.id !== id) };
  }

  /** The owner opened the task: its report is read. */
  markSeen(id: TaskId): void {
    const task = this.task(id);
    if (!task || !isTaskUnread(task)) return;
    this.#deps.writes.push({ kind: 'seen', taskId: id, at: nowTimestamp() });
  }

  applyFeed(message: TaskFeedMessage, machine: MachineId | null): void {
    this.#feeds.set(machine, reduceFeed(this.#feeds.get(machine) ?? EMPTY_FEED, message));
    if (message.type === 'task.upserted') this.#updateDetail(message.task);
    if (message.type === 'task.event') this.applyJournal(message.event);
  }

  /** A task from the shown project's stream or a write's answer. */
  applyTask(task: Task): void {
    const machine = this.#deps.machineOf(task.projectId);
    this.#feeds.set(machine, withTask(this.#feeds.get(machine) ?? EMPTY_FEED, task));
    this.#updateDetail(task);
    const closed = this.closed.data;
    if (closed && task.lifecycle !== 'open' && !closed.some((t) => t.id === task.id)) {
      this.closed = { ...this.closed, data: [task, ...closed] };
    }
  }

  /** An agent from the shown project's stream. */
  applyAgent(agent: FeedAgent): void {
    const machine = this.#deps.machineOf(agent.projectId);
    this.#feeds.set(machine, withAgent(this.#feeds.get(machine) ?? EMPTY_FEED, agent));
  }

  /** A journal line; the open task view's journal grows by it. */
  applyJournal(event: TaskEvent): void {
    const detail = this.#details.get(event.taskId);
    if (!detail || detail.journal.some((e) => e.id === event.id)) return;
    this.#details.set(event.taskId, { ...detail, journal: [...detail.journal, event] });
  }

  /** Forgets a machine that is no longer listed. */
  drop(machine: MachineId): void {
    this.#feeds.delete(machine);
  }

  #updateDetail(task: Task): void {
    const detail = this.#details.get(task.id);
    if (detail && detail.task.updatedAt <= task.updatedAt) {
      this.#details.set(task.id, { ...detail, task });
    }
  }
}
