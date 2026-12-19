import {
  newFolderId,
  newProjectId,
  type Project,
  type ProjectId,
  type TaskStatus,
} from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import type { FolderView, FolderViewNode } from './projectFolders.ts';
import {
  groupOrAll,
  projectTree,
  projectsOfGroup,
  recentItems,
  recentList,
  type TreeNode,
  type WorkStat,
} from './projectTree.ts';

const proj = (id: ProjectId): FolderViewNode => ({
  kind: 'project',
  id,
  project: { id } as Project,
  folderId: null,
});
type FolderNodeView = Extract<FolderViewNode, { kind: 'folder' }>;
const folder = (name: string, children: FolderViewNode[]): FolderNodeView => ({
  kind: 'folder',
  id: newFolderId(),
  name,
  parentId: null,
  children,
});

const [a, b, c, d] = [newProjectId(), newProjectId(), newProjectId(), newProjectId()];
const work = (count: number, needs = 0): WorkStat => ({ count, needs, failed: 0, working: 0 });
const stats = new Map<ProjectId, WorkStat>([
  [a, work(3, 1)],
  [c, work(2)],
]);
const statOf = (id: ProjectId) => stats.get(id) ?? work(0);

const craft = folder('Craft', [proj(a), proj(b), proj(c)]);
const tools = folder('Tools', [proj(d)]);
const view: FolderView = { groups: [craft, tools], ungrouped: [proj(newProjectId())] };

const names = (nodes: readonly TreeNode[]): string[] =>
  nodes.map((n) =>
    n.kind === 'folder'
      ? n.name
      : n.kind === 'quiet'
        ? `${String(n.projects.length)} quiet`
        : n.key,
  );

describe('projectTree', () => {
  it('lists a group’s projects with the ones that have nothing open folded last', () => {
    const tree = projectTree(view, craft.id, statOf);
    expect(names(tree)).toEqual([`p:${a}`, `p:${c}`, '1 quiet']);
    const quiet = tree.at(-1);
    expect(quiet?.kind === 'quiet' && quiet.projects[0]?.projectId).toBe(b);
  });

  it('shows every group and Ungrouped for All, with each folder’s work summed', () => {
    const tree = projectTree(view, 'all', statOf);
    expect(names(tree)).toEqual(['Craft', 'Tools', 'Ungrouped']);
    const first = tree[0];
    expect(first?.kind === 'folder' && first.stat).toEqual(work(5, 1));
    const last = tree[2];
    expect(last?.kind === 'folder' && last.ungrouped).toBe(true);
    expect(last?.kind === 'folder' && names(last.children)).toEqual(['1 quiet']);
  });

  it('falls back to All for a group that is gone', () => {
    expect(groupOrAll(view, newFolderId())).toBe('all');
    expect(groupOrAll(view, tools.id)).toBe(tools.id);
  });
});

describe('projectsOfGroup', () => {
  it('walks a group in tree order, and All as groups then ungrouped', () => {
    expect(projectsOfGroup(view, craft.id)).toEqual([a, b, c]);
    expect(projectsOfGroup(view, 'all').slice(0, 4)).toEqual([a, b, c, d]);
    expect(projectsOfGroup(view, 'all')).toHaveLength(5);
  });
});

describe('recentItems', () => {
  const now = Date.parse('2026-12-19T12:00:00Z');
  const hoursAgo = (id: string, hours: number, status: TaskStatus = 'reported') => ({
    id,
    status,
    activityAt: new Date(now - hours * 3_600_000).toISOString(),
  });
  const ids = (items: readonly { id: string }[]): string[] => items.map((i) => i.id);

  it('keeps up to five items from the last two days, and every one that needs you at any age', () => {
    const items = [
      hoursAgo('r1', 1),
      hoursAgo('r2', 2),
      hoursAgo('r3', 3),
      hoursAgo('r4', 4),
      hoursAgo('r5', 5),
      hoursAgo('r6', 6),
      hoursAgo('old', 49),
      hoursAgo('asks', 100, 'asks_you'),
      hoursAgo('stalled', 200, 'stalled'),
      hoursAgo('working', 300, 'working'),
    ];
    expect(ids(recentItems(items, now))).toEqual([
      'r1',
      'r2',
      'r3',
      'r4',
      'r5',
      'asks',
      'stalled',
      'working',
    ]);
  });

  it('keeps nothing when every item is old and idle', () => {
    expect(recentItems([hoursAgo('a', 49), hoursAgo('b', 72, 'todo')], now)).toEqual([]);
  });
});

describe('recentList', () => {
  const now = Date.parse('2026-12-19T12:00:00Z');
  const item = (id: string, hours: number, status: TaskStatus = 'reported', pinned = false) => ({
    id,
    status,
    pinned,
    activityAt: new Date(now - hours * 3_600_000).toISOString(),
  });
  const ids = (items: readonly { id: string }[]): string[] => items.map((i) => i.id);

  it("lists the group's unpinned items by last activity, the last two days and urgent ones first", () => {
    const byProject = new Map([
      [a, [item('a-new', 1), item('a-pinned', 0.5, 'reported', true), item('a-old', 80)]],
      [b, [item('b-mid', 10), item('b-stalled', 200, 'stalled')]],
      [c, Array.from({ length: 6 }, (_, i) => item(`c${String(i)}`, 20 + i))],
      [d, [item('d-other-group', 0.1)]],
    ]);
    const list = recentList([a, b, c], byProject, now);
    expect(ids(list.items)).toEqual([
      'a-new',
      'b-mid',
      'c0',
      'c1',
      'c2',
      'c3',
      'c4',
      'c5',
      'a-old',
      'b-stalled',
    ]);
    expect(ids(list.recent)).toEqual([
      'a-new',
      'b-mid',
      'c0',
      'c1',
      'c2',
      'c3',
      'c4',
      'c5',
      'b-stalled',
    ]);
  });
});
