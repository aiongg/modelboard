import {
  chatActivityAt,
  lastTurnAt,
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
  NavProjectView,
  NavTreeView,
  ProjectOptionView,
} from '../components/types.ts';
import { pinnedList } from '../lib/core/homeList.ts';
import {
  addWork,
  NO_WORK,
  recentItems,
  workOfStatus,
  type TreeNode,
  type WorkStat,
} from '../lib/core/projectTree.ts';
import { baseName } from '../lib/core/tabs.ts';
import { formatElapsed } from '../lib/core/usage.ts';
import type { BoardSlotsStore } from '../lib/state/boardSlotsStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import { navKey, type TasksStore } from '../lib/state/tasksStore.svelte.ts';

/** A nav row with what the lists order and pick it by. */
export interface Listed {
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
    return { kind: 'task', id: task.id };
  }

  refOfChat(agent: Pick<FeedAgent, 'id' | 'projectId'>): BoardSlotRef {
    return { kind: 'chat', id: agent.id };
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
        : sessions.reduce<string>((latest, s) => later(lastTurnAt(s), latest), task.createdAt);
    const at = later(this.#tasks.openedAt(id), task.updatedAt);
    return {
      view: {
        id,
        ref,
        projectId: project.id,
        machineName: this.#projects.machineLabel(this.#projects.computerOf(task.projectId)),
        projectKey: this.#projects.taskKeyOf(task.projectId) ?? project.key,
        color: project.color,
        path: taskPathOf(task),
        title: task.title,
        // A sub-task's prompt waits on the owner like the task's own.
        status: this.#tasks.waitsBelow(task.id) ? 'asks_you' : this.#tasks.status(task),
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
        machineName: this.#projects.machineLabel(this.#projects.computerOf(agent.projectId)),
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

  /** Home's pinned tasks and chats (sub-tasks too) in board order. */
  pinned(listed: readonly Listed[]): NavItemView[] {
    return pinnedList(
      listed
        .filter((r) => r.topLevel || r.slot !== null)
        .map((r) => ({ view: r.view, slot: r.slot })),
    ).map((r) => r.view);
  }

  /** When the item was last pinned or moved; null when not pinned or not known. */
  pinnedAtOf(ref: BoardSlotRef): string | null {
    return this.#slots.pinnedAtOf(ref);
  }

  /** Open chats and top-level tasks by project, latest activity first. */
  itemsByProject(listed: readonly Listed[]): Map<ProjectId, NavItemView[]> {
    const byProject = new Map<ProjectId, NavItemView[]>();
    const rows = listed
      .filter((r) => r.topLevel)
      .map((r) => r.view)
      .sort((a, b) => b.activityAt.localeCompare(a.activityAt));
    for (const view of rows)
      byProject.set(view.projectId, [...(byProject.get(view.projectId) ?? []), view]);
    return byProject;
  }

  /** What `items` have open: how many, and how many need you, failed or work. */
  workOf(items: readonly NavItemView[] | undefined): WorkStat {
    return (items ?? []).reduce((sum, { status }) => addWork(sum, workOfStatus(status)), NO_WORK);
  }

  /** The tree's nodes with the projects' names and open rows, the recent ones as of `now`. */
  treeView(
    nodes: readonly TreeNode[],
    byProject: ReadonlyMap<ProjectId, readonly NavItemView[]>,
    now: number,
  ): NavTreeView[] {
    const project = (node: Extract<TreeNode, { kind: 'project' }>): NavProjectView[] => {
      const shown = this.#projects.displayOf(node.projectId);
      if (!shown) return [];
      const items = byProject.get(shown.id) ?? [];
      return [
        {
          kind: 'project',
          key: node.key,
          projectId: shown.id,
          projectKey: shown.key,
          color: shown.color,
          name: this.#projects.label(shown),
          machineName: this.#projects.machineLabel(this.#projects.computerOf(shown.id)),
          stat: node.stat,
          items,
          recent: recentItems(items, now),
        },
      ];
    };
    return nodes.flatMap((n): NavTreeView[] => {
      if (n.kind === 'project') return project(n);
      if (n.kind === 'quiet') {
        return [{ kind: 'quiet', key: n.key, projects: n.projects.flatMap(project) }];
      }
      return [{ ...n, children: this.treeView(n.children, byProject, now) }];
    });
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
