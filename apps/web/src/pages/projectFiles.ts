import { fileName, type DiffData, type GitBranch, type ProjectId } from '@modelboard/shared';
import type { DiffWindowView, ProjectFilesActions, ProjectFilesData } from '../components/types.ts';
import type { DiffStore } from '../lib/state/diffStore.svelte.ts';
import type { FilesStore } from '../lib/state/filesStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';

const NO_BRANCHES: readonly GitBranch[] = [];

/** A live view of one project's files over the stores: every field reads them when used. */
export const projectFilesData = (files: FilesStore, diff: DiffStore): ProjectFilesData => ({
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
  downloadUrl: (path) => files.downloadUrl(path),
  get changes() {
    return diff.changes;
  },
  changeDiff: (path) => diff.changeDiff(path),
});

export const projectFilesActions = (files: FilesStore, diff: DiffStore): ProjectFilesActions => ({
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

/** The name of the project's folder, the first crumb of its file windows. */
export const projectFolderName = (projects: ProjectsStore, id: ProjectId): string => {
  const path = projects.all.get(id)?.path;
  return path ? fileName(path) || path : 'Project';
};
