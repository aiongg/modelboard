import type { ProjectId } from '@modelboard/shared';
import type { FolderView, FolderViewNode } from './projectFolders.ts';
import {
  UNGROUPED_KEY,
  groupOrAll,
  projectsOfGroup,
  type NavGroup,
} from './projectTree.ts';

/** Whether a task or chat made in `project` is missing from the nav's shown `group`. */
export const createdOutsideGroup = (
  view: FolderView,
  group: string,
  project: ProjectId,
): boolean => {
  const shown = groupOrAll(view, group);
  return shown !== 'all' && !projectsOfGroup(view, shown).includes(project);
};

/** What "Show" does: the group to switch to and the tree rows to open so the project shows. */
export interface Reveal {
  readonly group: NavGroup;
  /** Keys of the folders around the project, then the project's own. */
  readonly open: readonly string[];
}

/** The top-level folder holding `project` (else All) and the rows leading to it. */
export const revealProject = (view: FolderView, project: ProjectId): Reveal => {
  const find = (list: readonly FolderViewNode[], path: string[]): string[] | null => {
    for (const n of list) {
      if (n.kind === 'folder') {
        const found = find(n.children, [...path, `f:${n.id}`]);
        if (found) return found;
      } else if (n.project.id === project) return [...path, `p:${n.project.id}`];
    }
    return null;
  };
  for (const g of view.groups) {
    const found = g.kind === 'folder' ? find([g], []) : null;
    if (found && g.kind === 'folder') return { group: g.id, open: found };
  }
  const ungrouped = find(view.ungrouped, []) !== null;
  return { group: 'all', open: ungrouped ? [UNGROUPED_KEY, `p:${project}`] : [`p:${project}`] };
};
