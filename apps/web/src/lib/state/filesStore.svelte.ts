import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type {
  AllFilesResponse,
  FileContent,
  FileEntry,
  SearchFilesResponse,
  ProjectId,
} from '@modelboard/shared';
import { KeyedCache } from '../core/keyedCache.ts';
import type { Loadable } from '../core/loadable.ts';
import type { FileGateway } from '../ports/fileGateway.ts';
import { errorMessage } from '../ports/errors.ts';
import { LoadableMap } from './loadableMap.svelte.ts';

/** What a path of the project is: a folder, or a file with its content. */
export type FileShown =
  | { readonly kind: 'dir'; readonly mtime: number }
  | { readonly kind: 'file'; readonly mtime: number; readonly content: FileContent };

/** File reads kept per project; a window reads again what it shows once it is dropped. */
const FILES_KEPT = 50;
/** The project's file names are read again once they are this old. */
export const ALL_FILES_FRESH_MS = 10_000;

const ALL = 'all';
const searchKey = (query: string, caseSensitive: boolean): string =>
  `${caseSensitive ? 'A' : 'a'}${query}`;

interface SearchRun {
  readonly abort: AbortController;
  /** How many views show this search; it is cancelled and dropped when none does. */
  wanted: number;
}

/**
 * The files of one project as its file windows, the Files tab and search show them: file
 * reads, folder listings, file names and text search. Read-only.
 */
export class FilesStore {
  readonly projectId: ProjectId;
  readonly #gateway: FileGateway;
  readonly #files = new LoadableMap<FileShown>(FILES_KEPT);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- request bookkeeping, not state
  readonly #checking = new Set<string>();
  readonly #listings = new SvelteMap<string, readonly FileEntry[]>();
  readonly #listErrors = new SvelteMap<string, string>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- request bookkeeping, not state
  readonly #listing = new Set<string>();
  readonly #allFiles = new LoadableMap<AllFilesResponse>();
  #allFilesAt = 0;
  readonly #searches = new LoadableMap<SearchFilesResponse>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- request bookkeeping, not state
  readonly #searchRuns = new Map<string, SearchRun>();

  constructor(projectId: ProjectId, gateway: FileGateway) {
    this.projectId = projectId;
    this.#gateway = gateway;
  }

  file(path: string): Loadable<FileShown> {
    return this.#files.get(path);
  }

  /** Reads what `path` is and, for a file, its content. */
  load(path: string): Promise<void> {
    return this.#files.load(path, async () => {
      const stat = await this.#gateway.stat(this.projectId, path);
      if (stat.kind === 'dir') return { kind: 'dir', mtime: stat.mtime };
      const content = await this.#gateway.read(this.projectId, path);
      return { kind: 'file', mtime: stat.mtime, content };
    });
  }

  /**
   * Reads `path` again if it changed on disk since it was read; resolves whether it had. A read
   * dropped from memory is made again.
   */
  check(path: string): Promise<boolean> {
    return untrack(() => {
      const { data: shown, error } = this.#files.get(path);
      if (shown === null && error === null) void this.load(path);
      if (shown === null || this.#files.busy(path) || this.#checking.has(path)) {
        return Promise.resolve(false);
      }
      this.#checking.add(path);
      return this.#gateway.stat(this.projectId, path).then(
        (stat) => {
          this.#checking.delete(path);
          if (stat.mtime === shown.mtime || this.#files.busy(path)) return false;
          void this.load(path);
          return true;
        },
        () => {
          this.#checking.delete(path);
          return false;
        },
      );
    });
  }

  /** Folder listings read so far: folders first, then files. A failed first listing is empty. */
  get listings(): ReadonlyMap<string, readonly FileEntry[]> {
    return this.#listings;
  }

  /** Folders whose last listing failed, with why. */
  get listErrors(): ReadonlyMap<string, string> {
    return this.#listErrors;
  }

  /** Lists `folder` (again); the old listing stays until the new one is here. */
  list(folder: string): void {
    if (this.#listing.has(folder)) return;
    this.#listing.add(folder);
    this.#gateway.list(this.projectId, folder).then(
      (entries) => {
        this.#listing.delete(folder);
        this.#listings.set(folder, entries);
        this.#listErrors.delete(folder);
      },
      (error: unknown) => {
        this.#listing.delete(folder);
        this.#listErrors.set(folder, errorMessage(error));
        if (!this.#listings.has(folder)) this.#listings.set(folder, []);
      },
    );
  }

  /** Every file path of the project. */
  get allFiles(): Loadable<AllFilesResponse> {
    return this.#allFiles.get(ALL);
  }

  /** Reads the file paths unless the last answer is younger than `maxAgeMs`. */
  loadAllFiles(maxAgeMs = ALL_FILES_FRESH_MS): void {
    const fresh = untrack(() => this.#allFiles.get(ALL).data !== null);
    if (fresh && Date.now() - this.#allFilesAt < maxAgeMs) return;
    void this.#allFiles.load(ALL, async () => {
      const files = await this.#gateway.all(this.projectId);
      this.#allFilesAt = Date.now();
      return files;
    });
  }

  /** The lines holding `query` as typed, while some view has asked for it with `search`. */
  textSearch(query: string, caseSensitive: boolean): Loadable<SearchFilesResponse> {
    return this.#searches.get(searchKey(query, caseSensitive));
  }

  /**
   * Searches the project's text, once for any number of views showing the same search. Each
   * calls the returned function when it no longer shows it; the last one cancels the search and
   * drops its answer.
   */
  search(query: string, caseSensitive: boolean): () => void {
    const key = searchKey(query, caseSensitive);
    let run = this.#searchRuns.get(key);
    if (run) run.wanted++;
    else {
      const started: SearchRun = { abort: new AbortController(), wanted: 1 };
      run = started;
      this.#searchRuns.set(key, started);
      void this.#searches.load(key, () =>
        this.#gateway.search(this.projectId, query, caseSensitive, started.abort.signal),
      );
    }
    const mine = run;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      mine.wanted--;
      if (mine.wanted > 0 || this.#searchRuns.get(key) !== mine) return;
      mine.abort.abort();
      this.#searchRuns.delete(key);
      this.#searches.delete(key);
    };
  }

  /** Where the browser loads an image's or PDF's bytes from. */
  rawUrl(path: string): string {
    return this.#gateway.rawUrl(this.projectId, path);
  }

  /** Where the browser downloads any file from, as an attachment. */
  downloadUrl(path: string): string {
    return this.#gateway.downloadUrl(this.projectId, path);
  }
}

/** One `FilesStore` per project, made on first use. */
export class FilesStores {
  // Not reactive: pages look stores up while rendering, where creating one must not count as
  // a state change.
  readonly #stores: KeyedCache<ProjectId, FilesStore>;

  constructor(gateway: FileGateway) {
    this.#stores = new KeyedCache((id) => new FilesStore(id, gateway));
  }

  get(projectId: ProjectId): FilesStore {
    return this.#stores.get(projectId);
  }
}
