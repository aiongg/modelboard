import {
  apiPaths,
  CreateDirResponse,
  ListDirsResponse,
  ListWorkspacesResponse,
  MetaResponse,
  WorkspaceResponse,
} from '@modelboard/shared';
import type { WorkspaceGateway } from '../ports/workspaceGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpWorkspaceGateway = (http: HttpClient): WorkspaceGateway => ({
  getMeta: () => http.get(apiPaths.meta(), MetaResponse),
  async listWorkspaces() {
    return (await http.get(apiPaths.workspaces(), ListWorkspacesResponse)).workspaces;
  },
  async openWorkspace(input) {
    return (await http.post(apiPaths.workspaces(), input, WorkspaceResponse)).workspace;
  },
  async updateWorkspace(id, patch) {
    return (await http.patch(apiPaths.workspace(id), patch, WorkspaceResponse)).workspace;
  },
  listDirs: (path) => http.get(apiPaths.fsDirs(path), ListDirsResponse),
  async createDir(parent, name) {
    return (await http.post(apiPaths.fsDirs(), { parent, name }, CreateDirResponse)).path;
  },
});
