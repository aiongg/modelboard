import {
  apiPaths,
  GithubDetailResponse,
  GithubDiffFileResponse,
  GithubDiffResponse,
  GithubItemsResponse,
  GithubSummariesResponse,
  GithubSummaryResponse,
} from '@modelboard/shared';
import type { GithubGateway } from '../ports/githubGateway.ts';
import type { HttpClient } from './httpClient.ts';

/** The server gives a summary's model run 100 s. */
const SUMMARIZE_TIMEOUT_MS = 110_000;

export const createHttpGithubGateway = (http: HttpClient): GithubGateway => ({
  items: (projectId, repo, numbers) =>
    http.get(apiPaths.githubItems(projectId, repo, numbers), GithubItemsResponse),
  detail: (projectId, repo, number) =>
    http.get(apiPaths.githubDetail(projectId, repo, number), GithubDetailResponse),
  diff: (projectId, repo, number, base) =>
    http.get(apiPaths.githubDiff(projectId, repo, number, base), GithubDiffResponse),
  diffFile: (projectId, repo, number, base, path) =>
    http.get(apiPaths.githubDiffFile(projectId, repo, number, base, path), GithubDiffFileResponse),
  summaries: (projectId, repo, numbers) =>
    http.get(apiPaths.githubSummaries(projectId, repo, numbers), GithubSummariesResponse),
  summarize: (projectId, input) =>
    http
      .withTimeout(SUMMARIZE_TIMEOUT_MS)
      .post(apiPaths.githubSummary(projectId), input, GithubSummaryResponse),
});
