import {
  apiPaths,
  CreateDirResponse,
  ListDirsResponse,
  ListWorkspacesResponse,
  MetaResponse,
  WorkspaceResponse,
} from '@modelboard/shared';
import type { MachineRoutes } from '../ports/machines.ts';
import type { WorkspaceGateway } from '../ports/workspaceGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpWorkspaceGateway = (
  http: HttpClient,
  routes?: MachineRoutes,
): WorkspaceGateway => ({
  getMeta: (machine = null) => http.on(machine).get(apiPaths.meta(), MetaResponse),
  async listWorkspaces(machine = null) {
    const { workspaces } = await http
      .on(machine)
      .get(apiPaths.workspaces(), ListWorkspacesResponse);
    routes?.assign(
      machine,
      workspaces.map((w) => w.id),
    );
    return workspaces;
  },
  async openWorkspace(input, machine = null) {
    routes?.assign(machine, [input.id]);
    const { workspace } = await http
      .on(machine)
      .post(apiPaths.workspaces(), input, WorkspaceResponse);
    routes?.assign(machine, [workspace.id]);
    return workspace;
  },
  async updateWorkspace(id, patch) {
    return (await http.patch(apiPaths.workspace(id), patch, WorkspaceResponse)).workspace;
  },
  listDirs: (path, machine = null) => http.on(machine).get(apiPaths.fsDirs(path), ListDirsResponse),
  async createDir(parent, name, machine = null) {
    return (await http.on(machine).post(apiPaths.fsDirs(), { parent, name }, CreateDirResponse))
      .path;
  },
});
