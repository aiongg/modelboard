import { joinPath, type FileEntry } from '@modelboard/shared';

/** The folders holding `path`, outermost first, starting with the workspace folder `''`. */
export const ancestorFolders = (path: string): string[] => {
  const folders = [''];
  const segments = path === '' ? [] : path.split('/');
  for (let i = 1; i < segments.length; i++) folders.push(segments.slice(0, i).join('/'));
  return folders;
};

/** The folders a tree opens to show `path`: those holding it, and `path` itself if `open`. */
export const foldersShowing = (path: string, open: boolean): string[] => {
  const folders = ancestorFolders(path);
  if (open && path !== '') folders.push(path);
  return folders;
};

export interface TreeRow {
  path: string;
  name: string;
  kind: FileEntry['kind'];
  /** 0 for entries of the workspace folder. */
  depth: number;
  /** Folders: shown open. */
  expanded: boolean;
  /** Folders: open, with no listing yet. */
  loading: boolean;
}

/**
 * The visible rows of a folder tree: the workspace folder's entries, and inside each expanded
 * folder its entries, depth first. `listings` holds the folders loaded so far.
 */
export const treeRows = (
  listings: ReadonlyMap<string, readonly FileEntry[]>,
  expanded: ReadonlySet<string>,
): TreeRow[] => {
  const rows: TreeRow[] = [];
  const visit = (folder: string, depth: number): void => {
    for (const entry of listings.get(folder) ?? []) {
      const path = joinPath(folder, entry.name);
      const open = entry.kind === 'dir' && expanded.has(path);
      rows.push({
        path,
        name: entry.name,
        kind: entry.kind,
        depth,
        expanded: open,
        loading: open && !listings.has(path),
      });
      if (open) visit(path, depth + 1);
    }
  };
  visit('', 0);
  return rows;
};
