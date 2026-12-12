import { apiPaths, GithubDetailResponse, GithubItemsResponse } from '@modelboard/shared';
import type { GithubGateway } from '../ports/githubGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpGithubGateway = (http: HttpClient): GithubGateway => ({
  items: (workspaceId, repo, numbers) =>
    http.get(apiPaths.githubItems(workspaceId, repo, numbers), GithubItemsResponse),
  detail: (workspaceId, repo, number) =>
    http.get(apiPaths.githubDetail(workspaceId, repo, number), GithubDetailResponse),
});
