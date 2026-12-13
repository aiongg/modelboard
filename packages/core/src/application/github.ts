import { NotFoundError } from '../domain/errors.ts';
import { DIFF_FILES_MAX, fileLanguage, GITHUB_DIFF_FILE_MAX_BYTES } from '@modelboard/shared';
import type {
  DiffSide,
  GithubDetailResponse,
  GithubDiffFileResponse,
  GithubDiffResponse,
  GithubItemsResponse,
  ProjectId,
} from '@modelboard/shared';
import type { GitResult } from '../domain/ports.ts';
import type { CoreDeps } from './deps.ts';
import { diffFile } from './diff.ts';
import { parseUnifiedDiff, patchSides, pullRequestRange, remoteIsRepo } from './github-diff.ts';

/** The remote a project's clone fetches pull requests from. */
const REMOTE = 'origin';

const sideOfText = (text: string | null, binary: boolean, tooLarge: boolean): DiffSide => ({
  text: binary || tooLarge ? null : text,
  binary,
  tooLarge,
});

export const makeGithubUseCases = ({ github, repos, git, fs }: CoreDeps) => {
  /** `gh` runs in the project's folder. */
  const folderOf = async (projectId: ProjectId): Promise<string> => {
    const project = await repos.projects.findById(projectId);
    if (!project) throw new NotFoundError('project', projectId);
    return project.path;
  };

  /** The folder is a clone of `repo`, so its git can read the pull request. */
  const isCloneOf = async (cwd: string, repo: string): Promise<boolean> => {
    const url = await git.remoteUrl(cwd, REMOTE);
    return url !== null && remoteIsRepo(url, repo);
  };

  /** Brings the PR's head, and its base branch (the remote's default without one), up to date. */
  const fetchPullRequest = (
    cwd: string,
    number: number,
    base: string | null,
  ): Promise<GitResult<void>> => {
    const refs = pullRequestRange(number);
    return git.fetchRefs(cwd, REMOTE, [
      { source: `refs/pull/${String(number)}/head`, target: refs.head },
      { source: base === null ? 'HEAD' : `refs/heads/${base}`, target: refs.base },
    ]);
  };

  return {
    /** The issues and pull requests as GitHub shows them now (or a few seconds ago). */
    items: async (
      projectId: ProjectId,
      repo: string,
      numbers: readonly number[],
    ): Promise<GithubItemsResponse> => github.items(repo, numbers, await folderOf(projectId)),

    /** One issue or pull request with its full body, comments, reviews and checks. */
    detail: async (
      projectId: ProjectId,
      repo: string,
      number: number,
    ): Promise<GithubDetailResponse> => github.detail(repo, number, await folderOf(projectId)),

    /**
     * A pull request's changed files: from the project's clone when its origin is `repo`
     * (fetched again each time), else from `gh pr diff`. A merged PR whose head the base already
     * holds has no changes in `base...head`, so it reads `gh pr diff` too.
     */
    diff: async (
      projectId: ProjectId,
      repo: string,
      number: number,
      base: string | null,
    ): Promise<GithubDiffResponse> => {
      const cwd = await folderOf(projectId);
      if (await isCloneOf(cwd, repo)) {
        const fetched = await fetchPullRequest(cwd, number, base);
        if (!fetched.ok) return { ok: false, message: fetched.message };
        const merged = await git.headInBase(cwd, pullRequestRange(number));
        if (!merged.ok) return { ok: false, message: merged.message };
        if (!merged.value) {
          const listed = await git.files(cwd, pullRequestRange(number));
          if (!listed.ok) return { ok: false, message: listed.message };
          return {
            ok: true,
            source: 'git',
            files: listed.value.files,
            truncated: listed.value.truncated,
          };
        }
      }
      const diff = await github.pullRequestDiff(repo, number, cwd);
      if (!diff.ok) return diff;
      const files = parseUnifiedDiff(diff.text).map((f) => f.file);
      return {
        ok: true,
        source: 'gh',
        files: files.slice(0, DIFF_FILES_MAX),
        truncated: files.length > DIFF_FILES_MAX,
      };
    },

    /** One changed file of a pull request, read the way `diff` reads the list. */
    diffFile: async (
      projectId: ProjectId,
      repo: string,
      number: number,
      base: string | null,
      path: string,
    ): Promise<GithubDiffFileResponse> => {
      const cwd = await folderOf(projectId);
      if (await isCloneOf(cwd, repo)) {
        const range = pullRequestRange(number);
        let merged = await git.headInBase(cwd, range);
        // The list fetches the refs; without them (another clone, refs removed) fetch once here.
        if (!merged.ok && merged.reason === 'bad_ref') {
          const fetched = await fetchPullRequest(cwd, number, base);
          if (!fetched.ok) return { ok: false, message: fetched.message };
          merged = await git.headInBase(cwd, range);
        }
        if (!merged.ok) return { ok: false, message: merged.message };
        if (!merged.value) {
          const result = await diffFile(git, fs, cwd, range, path, GITHUB_DIFF_FILE_MAX_BYTES);
          return result.ok ? result : { ok: false, message: result.message };
        }
      }
      const diff = await github.pullRequestDiff(repo, number, cwd);
      if (!diff.ok) return diff;
      const found = parseUnifiedDiff(diff.text).find((f) => f.file.path === path);
      if (!found) return { ok: false, message: `${path} has no changes in this pull request` };
      const tooLarge = new TextEncoder().encode(found.patch).length > GITHUB_DIFF_FILE_MAX_BYTES;
      const { original, modified } =
        found.file.binary || tooLarge
          ? { original: null, modified: null }
          : patchSides(found.patch);
      return {
        ok: true,
        file: found.file,
        original: sideOfText(original, found.file.binary, tooLarge),
        modified: sideOfText(modified, found.file.binary, tooLarge),
        language: fileLanguage(found.file.path) ?? null,
      };
    },
  };
};

export type GithubUseCases = ReturnType<typeof makeGithubUseCases>;
