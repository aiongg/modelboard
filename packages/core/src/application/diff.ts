import { DIFF_TEXT_MAX_BYTES, diffLabel, fileLanguage } from '@modelboard/shared';
import type {
  DiffData,
  DiffFile,
  DiffFileResponse,
  DiffFilesResponse,
  DiffSide,
  GitBranchesResponse,
  WorkspaceId,
} from '@modelboard/shared';
import { DomainError, NotFoundError } from '../domain/errors.ts';
import type { FileSystem, GitRange, GitSource } from '../domain/ports.ts';
import { AGENT_TEXT_MAX_BYTES } from './files.ts';
import type { CoreDeps } from './deps.ts';

export const rangeOf = (data: { base?: string | null; head?: string | null }): GitRange => ({
  base: data.base ?? null,
  head: data.head ?? null,
});

export const diffFiles = async (
  git: GitSource,
  cwd: string,
  range: GitRange,
): Promise<DiffFilesResponse> => {
  const result = await git.files(cwd, range);
  return result.ok ? { ok: true, ...result.value } : result;
};

/** The working-tree side of a file: what the workspace folder holds now. */
const workingTreeSide = async (fs: FileSystem, root: string, path: string): Promise<DiffSide> => {
  try {
    const stat = await fs.statInside(root, path);
    if (stat.kind === 'dir') return { text: null, binary: false, tooLarge: false };
    if (stat.size > DIFF_TEXT_MAX_BYTES) return { text: null, binary: false, tooLarge: true };
    const bytes = await fs.readHead(stat.realPath, stat.size);
    if (bytes.includes(0)) return { text: null, binary: true, tooLarge: false };
    return { text: new TextDecoder().decode(bytes), binary: false, tooLarge: false };
  } catch (err) {
    if (err instanceof DomainError) return { text: null, binary: false, tooLarge: false };
    throw err;
  }
};

export const diffFile = async (
  git: GitSource,
  fs: FileSystem,
  cwd: string,
  range: GitRange,
  path: string,
  maxBytes = DIFF_TEXT_MAX_BYTES,
): Promise<DiffFileResponse> => {
  const listed = await git.files(cwd, range);
  if (!listed.ok) return listed;
  const file = listed.value.files.find((f) => f.path === path);
  if (!file) {
    return { ok: false, reason: 'failed', message: `${path} has no changes in this diff` };
  }
  const workingTree = range.base === null && range.head === null;
  const [original, modified] = await Promise.all([
    file.status === 'A'
      ? Promise.resolve({ ok: true as const, value: absent })
      : git.blob(cwd, range, 'old', file.oldPath ?? file.path, maxBytes),
    file.status === 'D'
      ? Promise.resolve({ ok: true as const, value: absent })
      : workingTree
        ? workingTreeSide(fs, cwd, file.path).then((value) => ({ ok: true as const, value }))
        : git.blob(cwd, range, 'new', file.path, maxBytes),
  ]);
  if (!original.ok) return original;
  if (!modified.ok) return modified;
  return {
    ok: true,
    file,
    original: original.value,
    modified: modified.value,
    language: fileLanguage(file.path) ?? null,
  };
};

const absent: DiffSide = { text: null, binary: false, tooLarge: false };

const countText = (file: DiffFile): string =>
  file.binary ? 'binary' : `+${String(file.additions ?? '?')} -${String(file.deletions ?? '?')}`;

const fileLine = (file: DiffFile): string =>
  `${file.status} ${file.oldPath === null ? file.path : `${file.oldPath} -> ${file.path}`} (${countText(file)})`;

/**
 * A diff as an agent reads it: the changed files with counts, and for a set `path` that file's
 * unified diff, cut at the size an agent reads of a file.
 */
export const diffTextForAgent = async (
  git: GitSource,
  cwd: string,
  data: DiffData,
): Promise<string> => {
  const range = rangeOf(data);
  const listed = await git.files(cwd, range);
  const label = diffLabel(range, listed.ok ? (listed.value.base ?? undefined) : undefined);
  if (!listed.ok) return `${label}: ${listed.message}`;
  const { files, truncated } = listed.value;
  if (data.path === null) {
    if (files.length === 0) return `${label}: no changes`;
    return [
      `${label}: ${String(files.length)} changed file${files.length === 1 ? '' : 's'}`,
      ...files.map(fileLine),
      ...(truncated ? ['[Only the first files are listed]'] : []),
    ].join('\n');
  }
  const file = files.find((f) => f.path === data.path);
  if (!file) return `${label}: ${data.path} has no changes`;
  if (file.binary) return `${label}: ${fileLine(file)}\nBinary file, no text diff`;
  const patch = await git.patch(cwd, range, file, AGENT_TEXT_MAX_BYTES);
  if (!patch.ok) return `${label}: ${patch.message}`;
  if (patch.value === null) {
    return `${label}: ${fileLine(file)}\nThe diff of this file is too large to show`;
  }
  return `${label}: ${fileLine(file)}\n\n${patch.value}`;
};

const workspaceRoot = async (
  repos: CoreDeps['repos'],
  workspaceId: WorkspaceId,
): Promise<string> => {
  const workspace = await repos.workspaces.findById(workspaceId);
  if (!workspace) throw new NotFoundError('workspace', workspaceId);
  return workspace.path;
};

/** Git diffs of a workspace's folder, for diff windows. */
export const makeDiffUseCases = ({ repos, fs, git }: CoreDeps) => ({
  branches: async (workspaceId: WorkspaceId): Promise<GitBranchesResponse> => {
    const result = await git.branches(await workspaceRoot(repos, workspaceId));
    return result.ok ? { ok: true, branches: result.value } : result;
  },
  files: async (workspaceId: WorkspaceId, range: GitRange): Promise<DiffFilesResponse> =>
    diffFiles(git, await workspaceRoot(repos, workspaceId), range),
  file: async (
    workspaceId: WorkspaceId,
    range: GitRange,
    path: string,
  ): Promise<DiffFileResponse> =>
    diffFile(git, fs, await workspaceRoot(repos, workspaceId), range, path),
});

export type DiffUseCases = ReturnType<typeof makeDiffUseCases>;
