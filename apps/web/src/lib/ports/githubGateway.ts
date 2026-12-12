import type {
  GithubDetailResponse,
  GithubDiffFileResponse,
  GithubDiffResponse,
  GithubItemsResponse,
  GithubSummariesResponse,
  GithubSummaryRequest,
  GithubSummaryResponse,
  WorkspaceId,
} from '@modelboard/shared';

/** Issues and pull requests through the server's `gh`. Rejects with `GatewayError`. */
export interface GithubGateway {
  items(
    workspaceId: WorkspaceId,
    repo: string,
    numbers: readonly number[],
  ): Promise<GithubItemsResponse>;
  detail(workspaceId: WorkspaceId, repo: string, number: number): Promise<GithubDetailResponse>;
  /** A pull request's changed files; `base` is its base branch when known. */
  diff(
    workspaceId: WorkspaceId,
    repo: string,
    number: number,
    base: string | null,
  ): Promise<GithubDiffResponse>;
  diffFile(
    workspaceId: WorkspaceId,
    repo: string,
    number: number,
    base: string | null,
    path: string,
  ): Promise<GithubDiffFileResponse>;
  /** The stored summaries of these items; never writes one. */
  summaries(
    workspaceId: WorkspaceId,
    repo: string,
    numbers: readonly number[],
  ): Promise<GithubSummariesResponse>;
  /** Writes a summary when needed (a model run of up to a minute or so). Safe to retry. */
  summarize(workspaceId: WorkspaceId, input: GithubSummaryRequest): Promise<GithubSummaryResponse>;
}
