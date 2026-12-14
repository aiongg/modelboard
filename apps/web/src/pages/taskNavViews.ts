import {
  chatActivityAt,
  type Actor,
  type AgentId,
  type BoardSlotRef,
  type FeedAgent,
  type ProjectId,
  type Task,
  type TaskId,
  taskPath as taskPathOf,
} from '@modelboard/shared';
import type { HitResolver } from '../lib/core/searchResults.ts';
import type {
  ClosedBy,
  ClosedTaskView,
  NavItemView,
  ProjectOptionView,
} from '../components/types.ts';
import { homeList } from '../lib/core/homeList.ts';
import { baseName } from '../lib/core/tabs.ts';
import { formatElapsed } from '../lib/core/usage.ts';
import type { BoardSlotsStore } from '../lib/state/boardSlotsStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import { navKey, type TasksStore } from '../lib/state/tasksStore.svelte.ts';

/** A nav row with what the lists order and pick it by. */
interface Listed {
  readonly view: NavItemView;
  /** Last opened here or changed, whichever is later. */
  readonly at: string;
  /** A chat or a task that is not a sub-task. */
  readonly topLevel: boolean;
  /** Its board slot; null when not pinned. */
  readonly slot: number | null;
}

const later = (a: string | null, b: string): string => (a !== null && a > b ? a : b);

/** Rows for the side nav and what the board names, over the stores. */
export class TaskNavViews {
  readonly #tasks: TasksStore;
  readonly #projects: ProjectsStore;
  readonly #slots: BoardSlotsStore;

  constructor(tasks: TasksStore, projects: ProjectsStore, slots: BoardSlotsStore) {
    this.#tasks = tasks;
    this.#projects = projects;
    this.#slots = slots;
  }

  refOfTask(task: Pick<Task, 'id' | 'projectId'>): BoardSlotRef {
    return { kind: 'task', id: task.id, machine: this.#projects.machineOf(task.projectId) };
  }

  refOfChat(agent: Pick<FeedAgent, 'id' | 'projectId'>): BoardSlotRef {
    return { kind: 'chat', id: agent.id, machine: this.#projects.machineOf(agent.projectId) };
  }

  taskRow(task: Task): Listed | undefined {
    const project = this.#projects.displayOf(task.projectId);
    if (!project) return undefined;
    const ref = this.refOfTask(task);
    const id = navKey('task', task.id);
    // A task with sessions shows its agents' last activity: `updatedAt` also moves on edits that
    // aren't work (a merge, a backfilled state).
    const sessions = this.#tasks.sessionsOf(task.id);
    const activity =
      sessions.length === 0
        ? task.updatedAt
        : sessions.reduce<string>((latest, s) => later(s.lastActivityAt, latest), task.createdAt);
    const at = later(this.#tasks.openedAt(id), task.updatedAt);
    return {
      view: {
        id,
        ref,
        projectId: project.id,
        machineName: this.#projects.machineLabel(ref.machine),
        projectKey: this.#projects.taskKeyOf(task.projectId) ?? project.key,
        color: project.color,
        path: taskPathOf(task),
        title: task.title,
        status: this.#tasks.status(task),
        pinned: this.#slots.isPinned(ref),
        activityAt: activity,
      },
      at,
      topLevel: task.parentId === null,
      slot: this.#slots.slotOf(ref),
    };
  }

  chatRow(agent: FeedAgent): Listed | undefined {
    const project = this.#projects.displayOf(agent.projectId);
    if (!project) return undefined;
    const ref = this.refOfChat(agent);
    const id = navKey('chat', agent.id);
    const activity = chatActivityAt(agent);
    const at = later(this.#tasks.openedAt(id), activity);
    return {
      view: {
        id,
        ref,
        projectId: project.id,
        machineName: this.#projects.machineLabel(ref.machine),
        projectKey: project.key,
        color: project.color,
        path: null,
        title: agent.title,
        status: this.#tasks.chatStatus(agent),
        pinned: this.#slots.isPinned(ref),
        activityAt: activity,
      },
      at,
      topLevel: true,
      slot: this.#slots.slotOf(ref),
    };
  }

  /** Every open task and chat, optionally of one project, most recent first. */
  listed(projectId: ProjectId | null): Listed[] {
    const rows = [
      ...this.#tasks.open.map((t) => this.taskRow(t)),
      ...this.#tasks.chats.map((c) => this.chatRow(c)),
    ].filter((r): r is Listed => r !== undefined);
    return rows
      .filter((r) => projectId === null || r.view.projectId === projectId)
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  /**
   * Home: open chats and top-level tasks, pinned ones (sub-tasks too) first. `listed` is every row,
   * unfiltered: the project filter narrows only the unpinned ones.
   */
  home(
    listed: readonly Listed[],
    projectId: ProjectId | null,
  ): { pinned: NavItemView[]; rest: NavItemView[] } {
    const { pinned, rest } = homeList(
      listed
        .filter((r) => r.topLevel || r.slot !== null)
        .map((r) => ({ view: r.view, activityAt: r.view.activityAt, slot: r.slot })),
      (r) => projectId === null || r.view.projectId === projectId,
    );
    return { pinned: pinned.map((r) => r.view), rest: rest.map((r) => r.view) };
  }

  /** Rows whose key or title holds every word of `query`. */
  search(listed: readonly Listed[], query: string): NavItemView[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return listed
      .map((r) => r.view)
      .filter((v) => {
        const key = v.path === null ? v.projectKey : `${v.projectKey}-${v.path}`;
        const text = `${key} ${v.title}`.toLowerCase();
        return words.every((w) => text.includes(w));
      });
  }

  /** Places server search hits among the stores' tasks and chats. */
  hitResolver(): HitResolver {
    return {
      row: (hit) => {
        if (hit.kind === 'task') {
          const task = this.#tasks.task(hit.id as TaskId);
          return task && this.taskRow(task)?.view;
        }
        const agent = this.#tasks.agent(hit.id as AgentId);
        return agent && this.chatRow(agent)?.view;
      },
      task: (hit) => {
        const task = hit.taskId === undefined ? undefined : this.#tasks.task(hit.taskId);
        const project = task && this.#projects.displayOf(task.projectId);
        return (
          task &&
          project && {
            projectKey: this.#projects.taskKeyOf(task.projectId) ?? project.key,
            color: project.color,
            path: taskPathOf(task),
          }
        );
      },
    };
  }

  /** Every project once, for the project filter and pickers. */
  projectOptions(): ProjectOptionView[] {
    return this.#projects.shown.map((p) => ({
      id: p.id,
      key: p.key,
      color: p.color,
      name: baseName(p.path),
      lastOpenedAt: p.lastOpenedAt,
    }));
  }

  closedRow(task: Task, now: number): ClosedTaskView | undefined {
    const project = this.#projects.displayOf(task.projectId);
    if (!project || task.lifecycle === 'open') return undefined;
    return {
      id: task.id,
      projectKey: this.#projects.taskKeyOf(task.projectId) ?? project.key,
      color: project.color,
      path: taskPathOf(task),
      title: task.title,
      outcome: task.lifecycle,
      closedBy: closedBy(task.closedBy),
      closedAgo: task.closedAt ? formatElapsed(now - Date.parse(task.closedAt)) : '',
      summary: task.closeSummary ?? '',
      evidence: task.closeEvidence.length,
    };
  }
}

/** The owner, a plugin, or else an agent (a session or the system). */
export const closedBy = (actor: Actor | null): ClosedBy =>
  actor === 'owner' ? 'owner' : actor?.startsWith('plugin:') === true ? 'plugin' : 'agent';
