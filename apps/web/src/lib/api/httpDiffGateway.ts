import {
  apiPaths,
  DiffFileResponse,
  DiffFilesResponse,
  GitBranchesResponse,
} from '@modelboard/shared';
import type { DiffGateway } from '../ports/diffGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpDiffGateway = (http: HttpClient): DiffGateway => ({
  files: (workspaceId, range) =>
    http.get(apiPaths.workspaceDiff(workspaceId, 'files', range), DiffFilesResponse),
  file: (workspaceId, range, path) =>
    http.get(apiPaths.workspaceDiff(workspaceId, 'file', { ...range, path }), DiffFileResponse),
  branches: (workspaceId) =>
    http.get(apiPaths.workspaceDiff(workspaceId, 'branches'), GitBranchesResponse),
});
