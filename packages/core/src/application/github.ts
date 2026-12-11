import { NotFoundError } from '../domain/errors.ts';
import type { GithubItemsResponse, WorkspaceId } from '@modelboard/shared';
import type { CoreDeps } from './deps.ts';

export const makeGithubUseCases = ({ github, repos }: CoreDeps) => ({
  /**
   * The issues and pull requests as GitHub shows them now (or a few seconds ago), read from the
   * workspace's folder.
   */
  items: async (
    workspaceId: WorkspaceId,
    repo: string,
    numbers: readonly number[],
  ): Promise<GithubItemsResponse> => {
    const workspace = await repos.workspaces.findById(workspaceId);
    if (!workspace) throw new NotFoundError('workspace', workspaceId);
    return github.items(repo, numbers, workspace.path);
  },
});

export type GithubUseCases = ReturnType<typeof makeGithubUseCases>;
