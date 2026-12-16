import { newFolderId, newProjectId, type Project, type ProjectId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import type { FolderView, FolderViewNode } from './projectFolders.ts';
import {
  groupOrAll,
  projectTree,
  projectsOfGroup,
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
