import type {
  AllFilesResponse,
  FileContent,
  FileEntry,
  FileStat,
  SearchFilesResponse,
  ProjectId,
} from '@modelboard/shared';

/**
 * Read-only files of a project folder; `path` is relative to it, `''` for the folder itself.
 * Rejects with `GatewayError`.
 */
export interface FileGateway {
  stat(projectId: ProjectId, path: string): Promise<FileStat>;
  /** Folders first, then files, each by name. */
  list(projectId: ProjectId, path: string): Promise<FileEntry[]>;
  read(projectId: ProjectId, path: string): Promise<FileContent>;
  /** Every file path of the project, relative to its folder. */
  all(projectId: ProjectId): Promise<AllFilesResponse>;
  /** Lines of the project's files holding `query` as typed; `signal` cancels the search. */
  search(
    projectId: ProjectId,
    query: string,
    caseSensitive: boolean,
    signal?: AbortSignal,
  ): Promise<SearchFilesResponse>;
  /** Where the browser loads an image's or PDF's bytes from. */
  rawUrl(projectId: ProjectId, path: string): string;
  /** Where the browser downloads any file from, as an attachment. */
  downloadUrl(projectId: ProjectId, path: string): string;
}
