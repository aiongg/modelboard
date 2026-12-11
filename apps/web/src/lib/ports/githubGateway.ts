import type { GithubItemsResponse, WorkspaceId } from '@modelboard/shared';

/** Issues and pull requests through the server's `gh`. Rejects with `GatewayError`. */
export interface GithubGateway {
  items(
    workspaceId: WorkspaceId,
    repo: string,
    numbers: readonly number[],
  ): Promise<GithubItemsResponse>;
}
