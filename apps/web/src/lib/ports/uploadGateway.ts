import type { ItemId, UploadId, WorkspaceId } from '@modelboard/shared';

export interface UploadOptions {
  /** Share of the bytes sent so far, from 0 to 1. */
  readonly onProgress?: (fraction: number) => void;
  readonly signal?: AbortSignal;
}

/** Files the user gives agents. Rejects with `GatewayError`. */
export interface UploadGateway {
  /**
   * Stores `file` in the workspace folder and resolves to its path there. Sending the same
   * `uploadId` again stores nothing new.
   */
  upload(
    workspaceId: WorkspaceId,
    uploadId: UploadId,
    name: string,
    file: Blob,
    options?: UploadOptions,
  ): Promise<string>;
}

/** A file waiting to be uploaded, with the file window made for it. */
export interface PendingUpload {
  readonly itemId: ItemId;
  readonly uploadId: UploadId;
  readonly workspaceId: WorkspaceId;
  readonly name: string;
  readonly file: Blob;
}

/** Files not uploaded yet, kept across reloads by item id. Never rejects: storing is best effort. */
export interface PendingUploadStorage {
  loadAll(): Promise<PendingUpload[]>;
  save(upload: PendingUpload): Promise<void>;
  remove(itemId: ItemId): Promise<void>;
}
