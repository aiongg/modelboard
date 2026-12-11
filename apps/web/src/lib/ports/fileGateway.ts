import type {
  AllFilesResponse,
  FileContent,
  FileEntry,
  FileStat,
  SearchFilesResponse,
  WorkspaceId,
} from '@modelboard/shared';

/**
 * Read-only files of a workspace folder; `path` is relative to it, `''` for the folder itself.
 * Rejects with `GatewayError`.
 */
export interface FileGateway {
  stat(workspaceId: WorkspaceId, path: string): Promise<FileStat>;
  /** Folders first, then files, each by name. */
  list(workspaceId: WorkspaceId, path: string): Promise<FileEntry[]>;
  read(workspaceId: WorkspaceId, path: string): Promise<FileContent>;
  /** Every file path of the workspace, relative to its folder. */
  all(workspaceId: WorkspaceId): Promise<AllFilesResponse>;
  /** Lines of the workspace's files holding `query` as typed; `signal` cancels the search. */
  search(
    workspaceId: WorkspaceId,
    query: string,
    caseSensitive: boolean,
    signal?: AbortSignal,
  ): Promise<SearchFilesResponse>;
  /** Where the browser loads an image's or PDF's bytes from. */
  rawUrl(workspaceId: WorkspaceId, path: string): string;
}
