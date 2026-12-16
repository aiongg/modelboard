import type {
  CreateProjectInput,
  ListDirsResponse,
  MachineId,
  MetaResponse,
  UpdateProjectPatch,
  Project,
  ProjectId,
} from '@modelboard/shared';

/**
 * Projects and the folders they can be opened from. `machine` names the instance a call goes
 * to; `null` is this one. Rejects with `GatewayError`.
 */
export interface ProjectGateway {
  getMeta(machine?: MachineId | null): Promise<MetaResponse>;
  listProjects(machine?: MachineId | null): Promise<Project[]>;
  /** Idempotent on the real path: the result may be an existing project with another id. */
  openProject(input: CreateProjectInput, machine?: MachineId | null): Promise<Project>;
  updateProject(id: ProjectId, patch: UpdateProjectPatch): Promise<Project>;
  /** Deletes a project's folders together; rejects with the reason while it has open tasks or running chats. */
  deleteProjects(ids: readonly ProjectId[]): Promise<Project[]>;
  /** Lists the folders in `path` (absolute or `~…`), or in the home folder. */
  listDirs(path?: string, machine?: MachineId | null): Promise<ListDirsResponse>;
  /** Creates `name` in `parent` and returns its absolute path. */
  createDir(parent: string, name: string, machine?: MachineId | null): Promise<string>;
}
