import type { ListDirsResponse, MachineId, Workspace } from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { errorMessage } from '../ports/errors.ts';
import type { WorkspaceGateway } from '../ports/workspaceGateway.ts';
import type { WorkspacesStore } from './workspacesStore.svelte.ts';

/** A listing omni-search asked for: null when it failed. */
export type FolderListing = ListDirsResponse | null | 'loading';

/**
 * Folders to open as workspaces: the folder picker's listing, and the folders omni-search
 * lists while it is open.
 */
export class FoldersStore {
  /** The folder the picker shows; null before its first answer. */
  listing = $state.raw<ListDirsResponse | null>(null);
  loading = $state(false);
  /** Why the picker's last listing, new folder or open failed. */
  error = $state<string | null>(null);
  /** The picker is opening a folder as a workspace. */
  opening = $state(false);
  /** Omni-search's listings, per path, while it is open; each path is asked once. */
  readonly listed = new SvelteMap<string, FolderListing>();
  /** Why omni-search could not open a folder. */
  searchError = $state<string | null>(null);

  readonly #gateway: WorkspaceGateway;
  readonly #workspaces: WorkspacesStore;
  /** The picker's latest listing request; an older one's answer is dropped. */
  #request = 0;
  /** Omni-search's current opening; answers from an earlier one are dropped. */
  #search = 0;

  constructor(gateway: WorkspaceGateway, workspaces: WorkspacesStore) {
    this.#gateway = gateway;
    this.#workspaces = workspaces;
  }

  /** Empties the picker, for its next opening; a listing still on its way is dropped. */
  reset(): void {
    this.#request++;
    this.listing = null;
    this.loading = false;
    this.error = null;
    this.opening = false;
  }

  /**
   * Lists the folders in `path` (absolute or `~…`; the home folder when absent) on `machine`.
   * True once the answer shows; false when it failed or a later listing superseded it.
   */
  async list(path: string | undefined, machine: MachineId | null): Promise<boolean> {
    const id = ++this.#request;
    this.loading = true;
    try {
      const result = await this.#gateway.listDirs(path, machine);
      if (id !== this.#request) return false;
      this.listing = result;
      this.error = null;
      return true;
    } catch (e) {
      if (id === this.#request) this.error = errorMessage(e);
      return false;
    } finally {
      if (id === this.#request) this.loading = false;
    }
  }

  /** Creates folder `name` in the listed folder; resolves to its path, null when it failed. */
  async createDir(name: string, machine: MachineId | null): Promise<string | null> {
    if (this.listing === null) return null;
    try {
      return await this.#gateway.createDir(this.listing.path, name, machine);
    } catch (e) {
      this.error = errorMessage(e);
      return null;
    }
  }

  /** Opens `path` as a workspace from the picker; null when it failed or one is opening. */
  async open(path: string, machine: MachineId | null): Promise<Workspace | null> {
    if (this.opening) return null;
    this.opening = true;
    try {
      return await this.#workspaces.openPath(path, machine);
    } catch (e) {
      this.error = errorMessage(e);
      return null;
    } finally {
      this.opening = false;
    }
  }

  /** Lists each of `paths` on this instance, unless it was asked since omni-search opened. */
  listOnce(paths: readonly string[]): void {
    const search = this.#search;
    for (const path of paths) {
      if (this.listed.has(path)) continue;
      this.listed.set(path, 'loading');
      this.#gateway.listDirs(path, null).then(
        (listing) => {
          if (search === this.#search) this.listed.set(path, listing);
        },
        () => {
          if (search === this.#search) this.listed.set(path, null);
        },
      );
    }
  }

  /** Opens `path` on this instance as a workspace from omni-search; null when it failed. */
  async openFromSearch(path: string): Promise<Workspace | null> {
    this.searchError = null;
    try {
      return await this.#workspaces.openPath(path);
    } catch (e) {
      this.searchError = errorMessage(e);
      return null;
    }
  }

  /** Omni-search closed: its listings and error go. */
  endSearch(): void {
    this.#search++;
    this.listed.clear();
    this.searchError = null;
  }
}
