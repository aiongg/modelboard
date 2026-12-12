import {
  apiPaths,
  GithubDetailResponse,
  GithubDiffFileResponse,
  GithubDiffResponse,
  GithubItemsResponse,
} from '@modelboard/shared';
import type { GithubGateway } from '../ports/githubGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpGithubGateway = (http: HttpClient): GithubGateway => ({
  items: (workspaceId, repo, numbers) =>
    http.get(apiPaths.githubItems(workspaceId, repo, numbers), GithubItemsResponse),
  detail: (workspaceId, repo, number) =>
    http.get(apiPaths.githubDetail(workspaceId, repo, number), GithubDetailResponse),
  diff: (workspaceId, repo, number, base) =>
    http.get(apiPaths.githubDiff(workspaceId, repo, number, base), GithubDiffResponse),
  diffFile: (workspaceId, repo, number, base, path) =>
    http.get(
      apiPaths.githubDiffFile(workspaceId, repo, number, base, path),
      GithubDiffFileResponse,
    ),
});
