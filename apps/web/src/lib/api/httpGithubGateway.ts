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
  summaries: (workspaceId, repo, numbers) =>
    http.get(apiPaths.githubSummaries(workspaceId, repo, numbers), GithubSummariesResponse),
  summarize: (workspaceId, input) =>
    http
      .withTimeout(SUMMARIZE_TIMEOUT_MS)
      .post(apiPaths.githubSummary(workspaceId), input, GithubSummaryResponse),
});
