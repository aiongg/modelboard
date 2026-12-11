import {
  AllFilesResponse,
  apiPaths,
  FileContent,
  FileStat,
  ListFilesResponse,
  SearchFilesResponse,
} from '@modelboard/shared';
import type { FileGateway } from '../ports/fileGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpFileGateway = (http: HttpClient, baseUrl = ''): FileGateway => ({
  stat: (workspaceId, path) =>
    http.get(apiPaths.workspaceFiles(workspaceId, 'stat', path), FileStat),
  async list(workspaceId, path) {
    return (await http.get(apiPaths.workspaceFiles(workspaceId, 'list', path), ListFilesResponse))
      .entries;
  },
  read: (workspaceId, path) =>
    http.get(apiPaths.workspaceFiles(workspaceId, 'content', path), FileContent),
  all: (workspaceId) => http.get(apiPaths.workspaceAllFiles(workspaceId), AllFilesResponse),
  search: (workspaceId, query, caseSensitive, signal) =>
    http.get(
      apiPaths.workspaceSearchFiles(workspaceId, query, caseSensitive),
      SearchFilesResponse,
      signal,
    ),
  rawUrl: (workspaceId, path) => `${baseUrl}${apiPaths.workspaceFiles(workspaceId, 'raw', path)}`,
});
