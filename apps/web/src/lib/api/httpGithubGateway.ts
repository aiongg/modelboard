import { apiPaths, GithubItemsResponse } from '@modelboard/shared';
import type { GithubGateway } from '../ports/githubGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpGithubGateway = (http: HttpClient): GithubGateway => ({
  items: (repo, numbers) => http.get(apiPaths.githubItems(repo, numbers), GithubItemsResponse),
});
