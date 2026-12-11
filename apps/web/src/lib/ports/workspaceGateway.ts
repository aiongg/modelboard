import type {
  CreateWorkspaceInput,
  ListDirsResponse,
  MetaResponse,
  UpdateWorkspacePatch,
  Workspace,
  WorkspaceId,
} from '@modelboard/shared';

/** Workspaces and the folders they can be opened from. Rejects with `GatewayError`. */
export interface WorkspaceGateway {
  getMeta(): Promise<MetaResponse>;
  listWorkspaces(): Promise<Workspace[]>;
  /** Idempotent on the real path: the result may be an existing workspace with another id. */
  openWorkspace(input: CreateWorkspaceInput): Promise<Workspace>;
  updateWorkspace(id: WorkspaceId, patch: UpdateWorkspacePatch): Promise<Workspace>;
  /** Lists the folders in `path` (absolute or `~…`), or in the home folder. */
  listDirs(path?: string): Promise<ListDirsResponse>;
  /** Creates `name` in `parent` and returns its absolute path. */
  createDir(parent: string, name: string): Promise<string>;
}
