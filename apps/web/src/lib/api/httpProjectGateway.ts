import {
  apiPaths,
  CreateDirResponse,
  DeleteProjectsResponse,
  ListDirsResponse,
  ListProjectsResponse,
  MetaResponse,
  ProjectResponse,
} from '@modelboard/shared';
import type { ProjectGateway } from '../ports/projectGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpProjectGateway = (http: HttpClient): ProjectGateway => ({
  getMeta: (machine = null) => http.on(machine).get(apiPaths.meta(), MetaResponse),
  async listProjects(machine = null) {
    const { projects } = await http.on(machine).get(apiPaths.projects(), ListProjectsResponse);
    return projects;
  },
  async openProject(input, machine = null) {
    const { project } = await http.on(machine).post(apiPaths.projects(), input, ProjectResponse);
    return project;
  },
  async updateProject(id, patch) {
    return (await http.patch(apiPaths.project(id), patch, ProjectResponse)).project;
  },
  async deleteProjects(ids) {
    const body = { ids: [...ids] };
    return (await http.post(apiPaths.projectsDelete(), body, DeleteProjectsResponse)).projects;
  },
  listDirs: (path, machine = null) => http.on(machine).get(apiPaths.fsDirs(path), ListDirsResponse),
  async createDir(parent, name, machine = null) {
    // The hub makes the folder on the machine the body names.
    const body = machine ? { parent, name, machine } : { parent, name };
    return (await http.on(machine).post(apiPaths.fsDirs(), body, CreateDirResponse)).path;
  },
});
