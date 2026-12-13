import {
  apiPaths,
  CreateDirResponse,
  ListDirsResponse,
  ListProjectsResponse,
  MetaResponse,
  ProjectResponse,
} from '@modelboard/shared';
import type { MachineRoutes } from '../ports/machines.ts';
import type { ProjectGateway } from '../ports/projectGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpProjectGateway = (
  http: HttpClient,
  routes?: MachineRoutes,
): ProjectGateway => ({
  getMeta: (machine = null) => http.on(machine).get(apiPaths.meta(), MetaResponse),
  async listProjects(machine = null) {
    const { projects } = await http.on(machine).get(apiPaths.projects(), ListProjectsResponse);
    routes?.assign(
      machine,
      projects.map((w) => w.id),
    );
    return projects;
  },
  async openProject(input, machine = null) {
    routes?.assign(machine, [input.id]);
    const { project } = await http.on(machine).post(apiPaths.projects(), input, ProjectResponse);
    routes?.assign(machine, [project.id]);
    return project;
  },
  async updateProject(id, patch) {
    return (await http.patch(apiPaths.project(id), patch, ProjectResponse)).project;
  },
  listDirs: (path, machine = null) => http.on(machine).get(apiPaths.fsDirs(path), ListDirsResponse),
  async createDir(parent, name, machine = null) {
    return (await http.on(machine).post(apiPaths.fsDirs(), { parent, name }, CreateDirResponse))
      .path;
  },
});
