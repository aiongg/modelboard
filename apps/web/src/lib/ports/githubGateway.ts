import type {
  GithubDetailResponse,
  GithubDiffFileResponse,
  GithubDiffResponse,
  GithubItemsResponse,
  GithubSummariesResponse,
  GithubSummaryRequest,
  GithubSummaryResponse,
  ProjectId,
} from '@modelboard/shared';

/** Issues and pull requests through the server's `gh`. Rejects with `GatewayError`. */
export interface GithubGateway {
  items(
    projectId: ProjectId,
    repo: string,
    numbers: readonly number[],
  ): Promise<GithubItemsResponse>;
  detail(projectId: ProjectId, repo: string, number: number): Promise<GithubDetailResponse>;
  /** A pull request's changed files; `base` is its base branch when known. */
  diff(
    projectId: ProjectId,
    repo: string,
    number: number,
    base: string | null,
  ): Promise<GithubDiffResponse>;
  diffFile(
    projectId: ProjectId,
    repo: string,
    number: number,
    base: string | null,
    path: string,
  ): Promise<GithubDiffFileResponse>;
  /** The stored summaries of these items; never writes one. */
  summaries(
    projectId: ProjectId,
    repo: string,
    numbers: readonly number[],
  ): Promise<GithubSummariesResponse>;
  /** Writes a summary when needed (a model run of up to a minute or so). Safe to retry. */
  summarize(projectId: ProjectId, input: GithubSummaryRequest): Promise<GithubSummaryResponse>;
}
