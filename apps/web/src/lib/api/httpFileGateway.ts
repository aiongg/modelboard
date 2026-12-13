import {
  AllFilesResponse,
  apiPaths,
  FileContent,
  FileStat,
  ListFilesResponse,
  SearchFilesResponse,
} from '@modelboard/shared';
import type { MachineRoutes } from '../ports/machines.ts';
import type { FileGateway } from '../ports/fileGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpFileGateway = (
  http: HttpClient,
  options: { baseUrl?: string; routes?: MachineRoutes } = {},
): FileGateway => ({
  stat: (projectId, path) => http.get(apiPaths.projectFiles(projectId, 'stat', path), FileStat),
  async list(projectId, path) {
    return (await http.get(apiPaths.projectFiles(projectId, 'list', path), ListFilesResponse))
      .entries;
  },
  read: (projectId, path) =>
    http.get(apiPaths.projectFiles(projectId, 'content', path), FileContent),
  all: (projectId) => http.get(apiPaths.projectAllFiles(projectId), AllFilesResponse),
  search: (projectId, query, caseSensitive, signal) =>
    http.get(
      apiPaths.projectSearchFiles(projectId, query, caseSensitive),
      SearchFilesResponse,
      signal,
    ),
  rawUrl: (projectId, path) => {
    const url = apiPaths.projectFiles(projectId, 'raw', path);
    return `${options.baseUrl ?? ''}${options.routes?.path(url) ?? url}`;
  },
});
