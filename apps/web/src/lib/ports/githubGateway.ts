import type { GithubItemsResponse } from '@modelboard/shared';

/** Issues and pull requests through the server's `gh`. Rejects with `GatewayError`. */
export interface GithubGateway {
  items(repo: string, numbers: readonly number[]): Promise<GithubItemsResponse>;
}
