import { newFolderId, newProjectId, type Project, type ProjectId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { createdOutsideGroup, revealProject } from './newItemNotice.ts';
import type { FolderView, FolderViewNode } from './projectFolders.ts';

const proj = (id: ProjectId): FolderViewNode => ({
  kind: 'project',
  id,
  project: { id } as Project,
  folderId: null,
});
const folder = (children: FolderViewNode[]) => ({
  kind: 'folder' as const,
  id: newFolderId(),
  name: 'F',
  parentId: null,
  children,
});

const [a, b, loose] = [newProjectId(), newProjectId(), newProjectId()];
const craft = folder([proj(a)]);
const tools = folder([proj(b)]);
const view: FolderView = { groups: [craft, tools], ungrouped: [proj(loose)] };

describe('createdOutsideGroup', () => {
  it('shows the notice for a project the shown group does not hold', () => {
    expect(createdOutsideGroup(view, tools.id, a)).toBe(true);
    expect(createdOutsideGroup(view, tools.id, loose)).toBe(true);
  });

  it('shows none inside the group, in All, or when the saved group is gone', () => {
    expect(createdOutsideGroup(view, craft.id, a)).toBe(false);
    expect(createdOutsideGroup(view, 'all', b)).toBe(false);
    expect(createdOutsideGroup(view, 'deleted', b)).toBe(false);
  });
});

describe('revealProject', () => {
  it('switches to the project’s group and opens its folder and row', () => {
    expect(revealProject(view, a)).toEqual({ group: craft.id, open: [`f:${craft.id}`, `p:${a}`] });
  });

  it('uses All and the Ungrouped folder for a project in no folder', () => {
    expect(revealProject(view, loose)).toEqual({
      group: 'all',
      open: ['f:ungrouped', `p:${loose}`],
    });
  });
});
