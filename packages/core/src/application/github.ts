import { NotFoundError } from '../domain/errors.ts';
import type { GithubDetailResponse, GithubItemsResponse, WorkspaceId } from '@modelboard/shared';
import type { CoreDeps } from './deps.ts';

export const makeGithubUseCases = ({ github, repos }: CoreDeps) => {
  /** `gh` runs in the workspace's folder. */
  const folderOf = async (workspaceId: WorkspaceId): Promise<string> => {
    const workspace = await repos.workspaces.findById(workspaceId);
    if (!workspace) throw new NotFoundError('workspace', workspaceId);
    return workspace.path;
  };

  return {
    /** The issues and pull requests as GitHub shows them now (or a few seconds ago). */
    items: async (
      workspaceId: WorkspaceId,
      repo: string,
      numbers: readonly number[],
    ): Promise<GithubItemsResponse> => github.items(repo, numbers, await folderOf(workspaceId)),

    /** One issue or pull request with its full body, comments, reviews and checks. */
    detail: async (
      workspaceId: WorkspaceId,
      repo: string,
      number: number,
    ): Promise<GithubDetailResponse> => github.detail(repo, number, await folderOf(workspaceId)),
  };
};

export type GithubUseCases = ReturnType<typeof makeGithubUseCases>;
