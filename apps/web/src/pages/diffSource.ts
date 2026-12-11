import type { WorkspaceId } from '@modelboard/shared';
import type { DiffSource } from '../components/types.ts';
import type { DiffGateway } from '../lib/ports/diffGateway.ts';

/** The git diffs of one workspace, for diff windows. */
export const diffSource = (diff: DiffGateway, workspaceId: WorkspaceId): DiffSource => ({
  files: (range) => diff.files(workspaceId, range),
  file: (range, path) => diff.file(workspaceId, range, path),
  branches: () => diff.branches(workspaceId),
});
