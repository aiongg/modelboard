import type {
  DiffFileResponse,
  DiffFilesResponse,
  GitBranchesResponse,
  ProjectId,
} from '@modelboard/shared';

/** Which two sides a diff compares; both null is the working tree. */
export interface DiffRange {
  base: string | null;
  head: string | null;
}

/**
 * Git diffs of a project folder. A folder that is no repository, or a ref that does not
 * exist, comes back as `{ ok: false }`; the rest rejects with `GatewayError`.
 */
export interface DiffGateway {
  files(projectId: ProjectId, range: DiffRange): Promise<DiffFilesResponse>;
  file(projectId: ProjectId, range: DiffRange, path: string): Promise<DiffFileResponse>;
  /** Local branches, most recent first. */
  branches(projectId: ProjectId): Promise<GitBranchesResponse>;
}
