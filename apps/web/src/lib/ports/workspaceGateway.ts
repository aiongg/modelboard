import type {
  CreateWorkspaceInput,
  ListDirsResponse,
  MachineId,
  MetaResponse,
  UpdateWorkspacePatch,
  Workspace,
  WorkspaceId,
} from '@modelboard/shared';

/**
 * Workspaces and the folders they can be opened from. `machine` names the instance a call goes
 * to; `null` is this one. Rejects with `GatewayError`.
 */
export interface WorkspaceGateway {
  getMeta(machine?: MachineId | null): Promise<MetaResponse>;
  listWorkspaces(machine?: MachineId | null): Promise<Workspace[]>;
  /** Idempotent on the real path: the result may be an existing workspace with another id. */
  openWorkspace(input: CreateWorkspaceInput, machine?: MachineId | null): Promise<Workspace>;
  updateWorkspace(id: WorkspaceId, patch: UpdateWorkspacePatch): Promise<Workspace>;
  /** Lists the folders in `path` (absolute or `~…`), or in the home folder. */
  listDirs(path?: string, machine?: MachineId | null): Promise<ListDirsResponse>;
  /** Creates `name` in `parent` and returns its absolute path. */
  createDir(parent: string, name: string, machine?: MachineId | null): Promise<string>;
}
