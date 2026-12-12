import type {
  DiffFileResponse,
  DiffFilesResponse,
  GitBranchesResponse,
  WorkspaceId,
} from '@modelboard/shared';
import { KeyedCache } from '../core/keyedCache.ts';
import type { Loadable } from '../core/loadable.ts';
import type { DiffGateway, DiffRange } from '../ports/diffGateway.ts';
import { LoadableMap } from './loadableMap.svelte.ts';

const WORKING_TREE: DiffRange = { base: null, head: null };
/** The working tree's changes are read at most this often. */
export const CHANGES_MIN_GAP_MS = 2_000;
/** File diffs kept per workspace; a window reads again what it shows once it is dropped. */
const DIFFS_KEPT = 50;

const BRANCHES = 'branches';
const rangeKey = (range: DiffRange): string => JSON.stringify([range.base, range.head]);
const fileKey = (range: DiffRange, path: string): string =>
  JSON.stringify([range.base, range.head, path]);

/** The git diffs of one workspace, shared by its diff windows, file windows and Files tab. */
export class DiffStore {
  readonly workspaceId: WorkspaceId;
  readonly #gateway: DiffGateway;
  readonly #lists = new LoadableMap<DiffFilesResponse>();
  readonly #files = new LoadableMap<DiffFileResponse>(DIFFS_KEPT);
  readonly #branches = new LoadableMap<GitBranchesResponse>();
  #changesAt = Number.NEGATIVE_INFINITY;
  #changesTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(workspaceId: WorkspaceId, gateway: DiffGateway) {
    this.workspaceId = workspaceId;
    this.#gateway = gateway;
  }

  /** The changed files between the range's two sides. */
  list(range: DiffRange): Loadable<DiffFilesResponse> {
    return this.#lists.get(rangeKey(range));
  }

  /** One file's diff between the range's two sides. */
  file(range: DiffRange, path: string): Loadable<DiffFileResponse> {
    return this.#files.get(fileKey(range, path));
  }

  /** Local branches, most recent first. */
  get branches(): Loadable<GitBranchesResponse> {
    return this.#branches.get(BRANCHES);
  }

  /** The working tree's changes against `HEAD`; null until read. */
  get changes(): DiffFilesResponse | null {
    return this.list(WORKING_TREE).data;
  }

  /** One file's working-tree diff against `HEAD`. */
  changeDiff(path: string): Loadable<DiffFileResponse> {
    return this.file(WORKING_TREE, path);
  }

  loadList(range: DiffRange): Promise<void> {
    const { base, head } = range;
    return this.#lists.load(rangeKey(range), () =>
      this.#gateway.files(this.workspaceId, { base, head }),
    );
  }

  loadFile(range: DiffRange, path: string): Promise<void> {
    const { base, head } = range;
    return this.#files.load(fileKey(range, path), () =>
      this.#gateway.file(this.workspaceId, { base, head }, path),
    );
  }

  loadBranches(): Promise<void> {
    return this.#branches.load(BRANCHES, () => this.#gateway.branches(this.workspaceId));
  }

  loadChangeDiff(path: string): Promise<void> {
    return this.loadFile(WORKING_TREE, path);
  }

  /** Reads the working tree's changes now, or once the last read is `CHANGES_MIN_GAP_MS` old. */
  refreshChanges(): void {
    if (this.#changesTimer !== undefined) return;
    const wait = this.#changesAt + CHANGES_MIN_GAP_MS - Date.now();
    if (wait > 0) {
      this.#changesTimer = setTimeout(() => {
        this.#changesTimer = undefined;
        this.refreshChanges();
      }, wait);
      return;
    }
    this.#changesAt = Date.now();
    void this.loadList(WORKING_TREE);
  }
}

/** One `DiffStore` per workspace, made on first use. */
export class DiffStores {
  // Not reactive: pages look stores up while rendering, where creating one must not count as
  // a state change.
  readonly #stores: KeyedCache<WorkspaceId, DiffStore>;

  constructor(gateway: DiffGateway) {
    this.#stores = new KeyedCache((id) => new DiffStore(id, gateway));
  }

  get(workspaceId: WorkspaceId): DiffStore {
    return this.#stores.get(workspaceId);
  }
}
