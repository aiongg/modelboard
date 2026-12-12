import { fileName, type DiffData, type GitBranch, type WorkspaceId } from '@modelboard/shared';
import type {
  DiffWindowView,
  WorkspaceFilesActions,
  WorkspaceFilesData,
} from '../components/types.ts';
import type { DiffStore } from '../lib/state/diffStore.svelte.ts';
import type { FilesStore } from '../lib/state/filesStore.svelte.ts';
import type { WorkspacesStore } from '../lib/state/workspacesStore.svelte.ts';

const NO_BRANCHES: readonly GitBranch[] = [];

/** A live view of one workspace's files over the stores: every field reads them when used. */
export const workspaceFilesData = (files: FilesStore, diff: DiffStore): WorkspaceFilesData => ({
  file: (path) => files.file(path),
  get listings() {
    return files.listings;
  },
  get listErrors() {
    return files.listErrors;
  },
  get allFiles() {
    return files.allFiles.data;
  },
  textSearch: (query, caseSensitive) => files.textSearch(query, caseSensitive),
  rawUrl: (path) => files.rawUrl(path),
  get changes() {
    return diff.changes;
  },
  changeDiff: (path) => diff.changeDiff(path),
});

export const workspaceFilesActions = (
  files: FilesStore,
  diff: DiffStore,
): WorkspaceFilesActions => ({
  onLoad: (path) => void files.load(path),
  onCheck: (path) => {
    void files.check(path).then((changed) => {
      if (changed) diff.refreshChanges();
    });
  },
  onList: (folder) => {
    files.list(folder);
  },
  onNeedAllFiles: () => {
    files.loadAllFiles();
  },
  onSearch: (query, caseSensitive) => files.search(query, caseSensitive),
  onNeedChanges: () => {
    diff.refreshChanges();
  },
  onLoadChangeDiff: (path) => void diff.loadChangeDiff(path),
});

/** A live view of what a diff window on `data` shows. */
export const diffWindowView = (diff: DiffStore, data: DiffData): DiffWindowView => ({
  get list() {
    return diff.list(data);
  },
  get detail() {
    return data.path === null ? null : diff.file(data, data.path);
  },
  get branches() {
    const branches = diff.branches.data;
    return branches?.ok ? branches.branches : NO_BRANCHES;
  },
});

/** Reads a diff window's changed files and, with `detail`, its open file and the branches. */
export const loadDiffWindow = (diff: DiffStore, data: DiffData, detail: boolean): void => {
  void diff.loadList(data);
  if (!detail) return;
  if (data.path !== null) void diff.loadFile(data, data.path);
  void diff.loadBranches();
};

/** The name of the workspace's folder, the first crumb of its file windows. */
export const workspaceFolderName = (workspaces: WorkspacesStore, id: WorkspaceId): string => {
  const path = workspaces.all.get(id)?.path;
  return path ? fileName(path) || path : 'Workspace';
};
