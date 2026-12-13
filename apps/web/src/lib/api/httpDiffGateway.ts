import {
  apiPaths,
  DiffFileResponse,
  DiffFilesResponse,
  GitBranchesResponse,
} from '@modelboard/shared';
import type { DiffGateway } from '../ports/diffGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpDiffGateway = (http: HttpClient): DiffGateway => ({
  files: (projectId, range) =>
    http.get(apiPaths.projectDiff(projectId, 'files', range), DiffFilesResponse),
  file: (projectId, range, path) =>
    http.get(apiPaths.projectDiff(projectId, 'file', { ...range, path }), DiffFileResponse),
  branches: (projectId) =>
    http.get(apiPaths.projectDiff(projectId, 'branches'), GitBranchesResponse),
});
