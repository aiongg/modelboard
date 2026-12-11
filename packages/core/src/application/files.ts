import { FILE_TEXT_MAX_BYTES, fileLanguage, fileMedia } from '@modelboard/shared';
import type { FileContent, FileEntry, FileStat, WorkspaceId } from '@modelboard/shared';
import { BINARY_SNIFF_BYTES, contentKind, textHead } from '../domain/file-content.ts';
import { DomainError, InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type { FileSystem, Repositories } from '../domain/ports.ts';
import type { CoreDeps } from './deps.ts';

/** What an agent reads of a text file: at most this many lines and bytes. */
export const AGENT_TEXT_MAX_LINES = 2_000;
export const AGENT_TEXT_MAX_BYTES = 200 * 1024;
const AGENT_LIST_MAX = 500;

interface AllFiles {
  paths: string[];
  truncated: boolean;
}

const workspaceRoot = async (repos: Repositories, workspaceId: WorkspaceId): Promise<string> => {
  const workspace = await repos.workspaces.findById(workspaceId);
  if (!workspace) throw new NotFoundError('workspace', workspaceId);
  return workspace.path;
};

const readContent = async (
  fs: FileSystem,
  root: string,
  path: string,
  maxBytes: number,
  maxLines?: number,
): Promise<FileContent> => {
  const file = await fs.statInside(root, path);
  if (file.kind === 'dir')
    throw new InvalidInputError(`${path || 'The workspace folder'} is a folder`);
  const media = fileMedia(path);
  const head = await fs.readHead(
    file.realPath,
    Math.min(file.size, media ? 0 : Math.max(maxBytes, BINARY_SNIFF_BYTES)),
  );
  const kind = contentKind(path, head);
  const base = { kind, size: file.size, mtime: file.mtime };
  if (kind !== 'text') return base;
  const language = fileLanguage(path);
  const { text, truncated } = textHead(head, file.size, maxBytes, maxLines);
  return { ...base, ...(language && { language }), text, ...(truncated && { truncated }) };
};

const formatSize = (bytes: number): string =>
  bytes < 1024
    ? `${String(bytes)} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** A file or folder as an agent reads it: a folder's listing, a text file's start, else a line. */
export const readFileForAgent = async (
  fs: FileSystem,
  root: string,
  path: string,
): Promise<string> => {
  const shown = path === '' ? '(workspace folder)' : path;
  try {
    const file = await fs.statInside(root, path);
    if (file.kind === 'dir') {
      const entries = await fs.listInside(root, path);
      const lines = entries
        .slice(0, AGENT_LIST_MAX)
        .map((e) => (e.kind === 'dir' ? `${e.name}/` : e.name));
      const more = entries.length - lines.length;
      return [`${shown}/ (folder)`, ...lines, ...(more > 0 ? [`… ${String(more)} more`] : [])].join(
        '\n',
      );
    }
    const content = await readContent(fs, root, path, AGENT_TEXT_MAX_BYTES, AGENT_TEXT_MAX_LINES);
    if (content.text === undefined) {
      return `${shown}: ${content.kind === 'binary' ? 'binary file' : content.kind}, ${formatSize(content.size)}`;
    }
    const cut = content.truncated
      ? `\n[Cut: only the start of this ${formatSize(content.size)} file is shown]`
      : '';
    return `${shown}\n\n${content.text}${cut}`;
  } catch (err) {
    if (err instanceof DomainError) return `${shown}: ${err.message}`;
    throw err;
  }
};

/** Most paths the quick-open list holds. */
export const ALL_FILES_MAX = 50_000;
const ALL_FILES_CACHE_MS = 10_000;

/** Files inside a workspace folder, read-only, for file windows. */
export const makeFileUseCases = ({ repos, fs }: CoreDeps) => {
  const allCache = new Map<WorkspaceId, { at: number; result: Promise<AllFiles> }>();
  return {
    stat: async (workspaceId: WorkspaceId, path: string): Promise<FileStat> => {
      const { kind, size, mtime } = await fs.statInside(
        await workspaceRoot(repos, workspaceId),
        path,
      );
      return { kind, size, mtime };
    },

    list: async (workspaceId: WorkspaceId, path: string): Promise<FileEntry[]> =>
      fs.listInside(await workspaceRoot(repos, workspaceId), path),

    read: async (workspaceId: WorkspaceId, path: string): Promise<FileContent> =>
      readContent(fs, await workspaceRoot(repos, workspaceId), path, FILE_TEXT_MAX_BYTES),

    /** The real path and media type of an image or PDF, for sending its bytes. */
    raw: async (
      workspaceId: WorkspaceId,
      path: string,
    ): Promise<{ realPath: string; type: string }> => {
      const media = fileMedia(path);
      if (!media) throw new InvalidInputError(`${path} is not an image or PDF`);
      const file = await fs.statInside(await workspaceRoot(repos, workspaceId), path);
      if (file.kind === 'dir') throw new InvalidInputError(`${path} is a folder`);
      return { realPath: file.realPath, type: media.type };
    },

    /** Every file path of the workspace, relative to its folder; cached for a few seconds. */
    all: (workspaceId: WorkspaceId): Promise<AllFiles> => {
      const now = Date.now();
      const cached = allCache.get(workspaceId);
      if (cached && now - cached.at < ALL_FILES_CACHE_MS) return cached.result;
      const result = workspaceRoot(repos, workspaceId).then((root) =>
        fs.listAll(root, ALL_FILES_MAX),
      );
      allCache.set(workspaceId, { at: now, result });
      // A failed listing is not kept.
      result.catch(() => {
        if (allCache.get(workspaceId)?.result === result) allCache.delete(workspaceId);
      });
      return result;
    },
  };
};

export type FileUseCases = ReturnType<typeof makeFileUseCases>;
