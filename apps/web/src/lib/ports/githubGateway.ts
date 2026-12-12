import type { GithubDetailResponse, GithubItemsResponse, WorkspaceId } from '@modelboard/shared';

/** Issues and pull requests through the server's `gh`. Rejects with `GatewayError`. */
export interface GithubGateway {
  items(
    workspaceId: WorkspaceId,
    repo: string,
    numbers: readonly number[],
  ): Promise<GithubItemsResponse>;
  detail(workspaceId: WorkspaceId, repo: string, number: number): Promise<GithubDetailResponse>;
}
