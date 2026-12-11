import { fileName, type WorkspaceId } from '@modelboard/shared';
import type { FileSource } from '../components/types.ts';
import type { DiffGateway } from '../lib/ports/diffGateway.ts';
import type { FileGateway } from '../lib/ports/fileGateway.ts';
import type { WorkspacesStore } from '../lib/state/workspacesStore.svelte.ts';

const WORKING_TREE = { base: null, head: null };

/** The files of one workspace, for file windows. */
export const fileSource = (
  files: FileGateway,
  diff: DiffGateway,
  workspaceId: WorkspaceId,
): FileSource => ({
  stat: (path) => files.stat(workspaceId, path),
  list: (path) => files.list(workspaceId, path),
  read: (path) => files.read(workspaceId, path),
  all: () => files.all(workspaceId),
  search: (query, caseSensitive, signal) => files.search(workspaceId, query, caseSensitive, signal),
  rawUrl: (path) => files.rawUrl(workspaceId, path),
  changes: () => diff.files(workspaceId, WORKING_TREE),
  changeDiff: (path) => diff.file(workspaceId, WORKING_TREE, path),
});

/** The name of the workspace's folder, the first crumb of its file windows. */
export const workspaceFolderName = (workspaces: WorkspacesStore, id: WorkspaceId): string => {
  const path = workspaces.all.get(id)?.path;
  return path ? fileName(path) || path : 'Workspace';
};
