import type { FolderId, ProjectId, TaskStatus } from '@modelboard/shared';
import type { FolderView, FolderViewNode } from './projectFolders.ts';

/** What a project, or a folder of projects, has open: its tasks and task-less chats. */
export interface WorkStat {
  readonly count: number;
  /** Asks you or waits for your review. */
  readonly needs: number;
  readonly failed: number;
  readonly working: number;
}

export const NO_WORK: WorkStat = { count: 0, needs: 0, failed: 0, working: 0 };

export const addWork = (a: WorkStat, b: WorkStat): WorkStat => ({
  count: a.count + b.count,
  needs: a.needs + b.needs,
  failed: a.failed + b.failed,
  working: a.working + b.working,
});

/** What one open task or chat with `status` adds to its project's stat. */
export const workOfStatus = (status: TaskStatus): WorkStat => ({
  count: 1,
  needs: status === 'asks_you' || status === 'review' ? 1 : 0,
  failed: status === 'stalled' ? 1 : 0,
  working: status === 'working' || status === 'queued' ? 1 : 0,
});

/** How long after its last activity an item still shows under its open project. */
export const RECENT_MS = 48 * 60 * 60 * 1000;
/** At most this many recent items show under an open project. */
export const RECENT_MAX = 5;

/**
 * The items a list shows before "Show all", in their order: every one that needs you, failed or
 * works, whatever its age, and those active in the last `RECENT_MS` while fewer than `max` show.
 * `activityAt` is the time the list is sorted by.
 */
export const recentItems = <T extends { readonly activityAt: string; readonly status: TaskStatus }>(
  items: readonly T[],
  now: number,
  max = RECENT_MAX,
): T[] => {
  const since = now - RECENT_MS;
  const shown: T[] = [];
  for (const item of items) {
    const stat = workOfStatus(item.status);
    if (stat.needs + stat.failed + stat.working > 0) shown.push(item);
    else if (shown.length < max && Date.parse(item.activityAt) >= since) shown.push(item);
  }
  return shown;
};

/** The nav's lower list: the group's folders and projects, or its items by last activity. */
export type NavView = 'folders' | 'recent';

export interface RecentList<T> {
  /** Every open item of the group that is not pinned, last activity first. */
  readonly items: readonly T[];
  /** What shows before "Show all": `recentItems` of `items`, with no cap on the count. */
  readonly recent: readonly T[];
}

/**
 * The Recent view: the open items of `projects` (the shown group's) in one list, leaving out the
 * pinned ones, which show right above it.
 */
export const recentList = <
  T extends { readonly activityAt: string; readonly status: TaskStatus; readonly pinned: boolean },
>(
  projects: readonly ProjectId[],
  byProject: ReadonlyMap<ProjectId, readonly T[]>,
  now: number,
): RecentList<T> => {
  const items = projects
    .flatMap((id) => byProject.get(id) ?? [])
    .filter((i) => !i.pinned)
    .sort((a, b) => b.activityAt.localeCompare(a.activityAt));
  return { items, recent: recentItems(items, now, Infinity) };
};

/** The group the nav shows: a top-level folder, or every one. */
export type NavGroup = FolderId | 'all';

/** Key of the folder that stands for the projects in no folder. */
export const UNGROUPED_KEY = 'f:ungrouped';

export type TreeNode =
  | {
      readonly kind: 'folder';
      /** `f:` and the folder's id, or `UNGROUPED_KEY`. */
      readonly key: string;
      readonly name: string;
      readonly ungrouped: boolean;
      readonly stat: WorkStat;
      readonly children: readonly TreeNode[];
    }
  | {
      readonly kind: 'project';
      /** `p:` and the project's id. */
      readonly key: string;
      readonly projectId: ProjectId;
      readonly stat: WorkStat;
    }
  | {
      /** The projects of one folder with nothing open, folded into one row. */
      readonly kind: 'quiet';
      /** `q:` and the key of the folder, or the group. */
      readonly key: string;
      readonly projects: readonly Extract<TreeNode, { kind: 'project' }>[];
    };

/** `group` if the view has such a top-level folder, else All (the folder was deleted). */
export const groupOrAll = (view: FolderView, group: string): NavGroup =>
  view.groups.some((g) => g.kind === 'folder' && g.id === group) ? (group as FolderId) : 'all';

/**
 * The nav's tree for `group`: its folders and projects, in the owner's order. A project with
 * nothing open joins the "quiet" row at the end of its folder; folders always show. All lists
 * every top-level folder, then Ungrouped.
 */
export const projectTree = (
  view: FolderView,
  group: NavGroup,
  statOf: (id: ProjectId) => WorkStat,
): TreeNode[] => {
  const nodes = (list: readonly FolderViewNode[], parentKey: string): TreeNode[] => {
    const shown: TreeNode[] = [];
    const quiet: Extract<TreeNode, { kind: 'project' }>[] = [];
    for (const n of list) {
      if (n.kind === 'folder') {
        shown.push(folder(n.id, n.name, false, n.children));
        continue;
      }
      const project: Extract<TreeNode, { kind: 'project' }> = {
        kind: 'project',
        key: `p:${n.project.id}`,
        projectId: n.project.id,
        stat: statOf(n.project.id),
      };
      if (project.stat.count > 0) shown.push(project);
      else quiet.push(project);
    }
    if (quiet.length > 0) shown.push({ kind: 'quiet', key: `q:${parentKey}`, projects: quiet });
    return shown;
  };

  const folder = (
    id: string,
    name: string,
    ungrouped: boolean,
    children: readonly FolderViewNode[],
  ): TreeNode => {
    const key = ungrouped ? UNGROUPED_KEY : `f:${id}`;
    const inside = nodes(children, key);
    return { kind: 'folder', key, name, ungrouped, stat: totalOf(inside), children: inside };
  };

  const selected = group === 'all' ? undefined : view.groups.find((g) => g.id === group);
  if (selected?.kind === 'folder') return nodes(selected.children, `f:${selected.id}`);
  const top = view.groups.flatMap((g) =>
    g.kind === 'folder' ? [folder(g.id, g.name, false, g.children)] : [],
  );
  if (view.ungrouped.length > 0) top.push(folder('ungrouped', 'Ungrouped', true, view.ungrouped));
  return top;
};

const totalOf = (nodes: readonly TreeNode[]): WorkStat =>
  nodes.reduce((sum, n) => (n.kind === 'quiet' ? sum : addWork(sum, n.stat)), NO_WORK);

/** The ids of the projects `group` holds, in tree order. */
export const projectsOfGroup = (view: FolderView, group: NavGroup): ProjectId[] => {
  const walk = (list: readonly FolderViewNode[]): ProjectId[] =>
    list.flatMap((n) => (n.kind === 'folder' ? walk(n.children) : [n.project.id]));
  const selected = group === 'all' ? undefined : view.groups.find((g) => g.id === group);
  return selected?.kind === 'folder'
    ? walk(selected.children)
    : [...walk(view.groups), ...walk(view.ungrouped)];
};
