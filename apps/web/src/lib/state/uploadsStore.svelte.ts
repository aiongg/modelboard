import type { ItemId } from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { isImagePath } from '../core/thumbnails.ts';
import { errorMessage, isRetryable } from '../ports/errors.ts';
import type { PendingUpload, PendingUploadStorage, UploadGateway } from '../ports/uploadGateway.ts';

/** Where an upload stands, by the file window made for it; absent once uploaded. */
export interface UploadState {
  /** Share sent, from 0 to 1. */
  readonly progress: number;
  /** Why the last attempt failed; null while it runs. */
  readonly error: string | null;
  readonly retryable: boolean;
}

/**
 * Files the user gives agents, from choosing them until the server has them. Each waits in
 * storage until it is uploaded, so a reload resumes it.
 */
export class UploadsStore {
  readonly states = new SvelteMap<ItemId, UploadState>();
  /** Blob URLs of the pictures being uploaded, to show before the server has them. */
  readonly previews = new SvelteMap<ItemId, string>();
  readonly #pending = new SvelteMap<ItemId, PendingUpload>();
  readonly #aborts = new SvelteMap<ItemId, AbortController>();
  readonly #gateway: UploadGateway;
  readonly #storage: PendingUploadStorage;

  constructor(gateway: UploadGateway, storage: PendingUploadStorage) {
    this.#gateway = gateway;
    this.#storage = storage;
  }

  /** Uploads what a previous page left unfinished. Needs a signed-in session. */
  async resume(): Promise<void> {
    const stored = await this.#storage.loadAll();
    await Promise.all(stored.filter((u) => !this.#pending.has(u.itemId)).map((u) => this.#run(u)));
  }

  start(upload: PendingUpload): void {
    void this.#storage.save(upload);
    void this.#run(upload);
  }

  retry(itemId: ItemId): void {
    const upload = this.#pending.get(itemId);
    if (upload && !this.#aborts.has(itemId)) void this.#run(upload);
  }

  /** Retries uploads that failed for a reason that may have passed, e.g. the device was offline. */
  retryFailed(): void {
    for (const [itemId, state] of this.states) {
      if (state.error !== null && state.retryable) this.retry(itemId);
    }
  }

  /** Stops and forgets the upload; true when there was one. */
  cancel(itemId: ItemId): boolean {
    if (!this.#pending.has(itemId)) return false;
    this.#aborts.get(itemId)?.abort();
    this.#forget(itemId);
    return true;
  }

  #forget(itemId: ItemId): void {
    this.#pending.delete(itemId);
    this.#aborts.delete(itemId);
    this.states.delete(itemId);
    const preview = this.previews.get(itemId);
    if (preview !== undefined) URL.revokeObjectURL(preview);
    this.previews.delete(itemId);
    void this.#storage.remove(itemId);
  }

  async #run(upload: PendingUpload): Promise<void> {
    const { itemId } = upload;
    const abort = new AbortController();
    this.#pending.set(itemId, upload);
    this.#aborts.set(itemId, abort);
    this.states.set(itemId, { progress: 0, error: null, retryable: false });
    if (
      !this.previews.has(itemId) &&
      isImagePath(upload.name) &&
      typeof URL.createObjectURL === 'function'
    ) {
      this.previews.set(itemId, URL.createObjectURL(upload.file));
    }
    try {
      await this.#gateway.upload(upload.projectId, upload.uploadId, upload.name, upload.file, {
        signal: abort.signal,
        onProgress: (progress) => {
          if (!abort.signal.aborted)
            this.states.set(itemId, { progress, error: null, retryable: false });
        },
      });
      if (!abort.signal.aborted) this.#forget(itemId);
    } catch (error) {
      if (abort.signal.aborted) return;
      this.#aborts.delete(itemId);
      this.states.set(itemId, {
        progress: 0,
        error: errorMessage(error),
        retryable: isRetryable(error),
      });
    }
  }
}
