import type { GithubItemsResponse } from '@modelboard/shared';
import type { CoreDeps } from './deps.ts';

export const makeGithubUseCases = ({ github }: CoreDeps) => ({
  /** The issues and pull requests as GitHub shows them now (or a few seconds ago). */
  items: (repo: string, numbers: readonly number[]): Promise<GithubItemsResponse> =>
    github.items(repo, numbers),
});

export type GithubUseCases = ReturnType<typeof makeGithubUseCases>;
