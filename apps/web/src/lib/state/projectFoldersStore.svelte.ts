import {
  EMPTY_FOLDER_TREE,
  FOLDER_NAME_MAX,
  byPosition,
  newFolderId,
  positionBetween,
  type FolderId,
  type FolderNode,
  type FolderOp,
  type FolderTree,
} from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import {
  canMoveNode,
  folderView,
  planMove,
  planShift,
  withFolderOps,
  type FolderView,
} from '../core/projectFolders.ts';
import { errorMessage } from '../ports/errors.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { ProjectFolderGateway } from '../ports/projectFolderGateway.ts';
import type { PendingWrites } from './pendingWrites.svelte.ts';
import type { ProjectsStore } from './projectsStore.svelte.ts';

export type { FolderView, FolderViewNode } from '../core/projectFolders.ts';

export const DEFAULT_FOLDER_NAME = 'New folder';

const folderName = (name: string): string => name.trim().slice(0, FOLDER_NAME_MAX).trim();

export interface ProjectFoldersStoreOptions {
  readonly gateway: ProjectFolderGateway;
  readonly writes: PendingWrites;
  readonly projects: ProjectsStore;
  /** Folder names being typed, by folder id. */
  readonly nameDrafts: KeyedStorage<string>;
}

/**
 * The owner's folders of projects. Every change shows at once, and is sent in order until the
 * server has it; a reload keeps what has not gone out, and the folder names being typed.
 */
export class ProjectFoldersStore {
  readonly #gateway: ProjectFolderGateway;
  readonly #writes: PendingWrites;
  readonly #projects: ProjectsStore;
  readonly #draftStorage: KeyedStorage<string>;
  readonly #drafts = new SvelteMap<FolderId, string>();
  /** The server's tree, as last loaded, streamed or answered. */
  #server = $state.raw<FolderTree>(EMPTY_FOLDER_TREE);
  loaded = $state(false);
  error = $state<string | null>(null);

  /** The server's tree with the pending ops applied. */
  readonly tree = $derived.by(() =>
    withFolderOps(
      this.#server,
      this.#writes.pending.flatMap((w) => (w.kind === 'folderOp' ? [w.op] : [])),
    ),
  );

  /** What to show: the folders with the shown projects in them, and the projects in none. */
  readonly view: FolderView = $derived.by(() =>
    folderView(this.tree, this.#projects.shown, (id) => this.#projects.primaryOf(id)),
  );

  constructor(options: ProjectFoldersStoreOptions) {
    this.#gateway = options.gateway;
    this.#writes = options.writes;
    this.#projects = options.projects;
    this.#draftStorage = options.nameDrafts;
    for (const [id, text] of options.nameDrafts.loadAll()) this.#drafts.set(id as FolderId, text);
  }

  async load(): Promise<void> {
    try {
      this.#server = await this.#gateway.getTree();
      this.loaded = true;
      this.error = null;
    } catch (error) {
      this.error = errorMessage(error);
    }
  }

  /** The whole tree from an event or an op's answer. */
  replace(tree: FolderTree): void {
    this.#server = tree;
    this.loaded = true;
  }

  /** Adds a folder first among `parentId`'s children (null: a new group). */
  createFolder(parentId: FolderId | null, name = DEFAULT_FOLDER_NAME): FolderId {
    const tree = this.tree;
    const siblings =
      parentId === null
        ? tree.folders.filter((f) => f.parentId === null)
        : [
            ...tree.folders.filter((f) => f.parentId === parentId),
            ...tree.entries.filter((e) => e.folderId === parentId),
          ];
    const first = siblings.sort(byPosition)[0];
    const id = newFolderId();
    this.#push({
      kind: 'create',
      folder: {
        id,
        name: folderName(name) || DEFAULT_FOLDER_NAME,
        parentId,
        position: positionBetween(null, first?.position ?? null) ?? 0,
      },
    });
    return id;
  }

  /** Renames the folder and ends its name draft; an empty name keeps the old one. */
  rename(id: FolderId, name: string): void {
    this.clearNameDraft(id);
    const trimmed = folderName(name);
    if (trimmed === '') return;
    this.#push({ kind: 'rename', folderId: id, name: trimmed });
  }

  /** False for a folder into itself or its own subfolder. */
  canMove(node: FolderNode, parentId: FolderId | null): boolean {
    return canMoveNode(this.tree, node, parentId);
  }

  /**
   * Puts `node` in `parentId` just before `before`, or last when `before` is null or not there.
   * Last among the ungrouped projects is after the ones placed, before those shown by name.
   * Does nothing when `canMove` is false.
   */
  move(node: FolderNode, parentId: FolderId | null, before: FolderNode | null = null): void {
    this.#pushAll(planMove(this.tree, this.view, node, parentId, before));
  }

  /**
   * Swaps `node` with its previous (-1) or next (1) sibling; at the top level folders only
   * among folders and projects only among projects.
   */
  shift(node: FolderNode, dir: -1 | 1): void {
    this.#pushAll(planShift(this.tree, this.view, node, dir));
  }

  /**
   * Deletes the folder; its folders and projects move up to its parent. Returns the undo,
   * which brings it back with its direct children where they were.
   */
  remove(id: FolderId): () => void {
    const tree = this.tree;
    const folder = tree.folders.find((f) => f.id === id);
    if (!folder) return () => undefined;
    const children = [
      ...tree.folders
        .filter((f) => f.parentId === id)
        .map((f) => ({ node: { kind: 'folder', id: f.id } as const, position: f.position })),
      ...tree.entries
        .filter((e) => e.folderId === id)
        .map((e) => ({
          node: { kind: 'project', id: e.projectId } as const,
          position: e.position,
        })),
    ];
    this.#push({ kind: 'delete', folderId: id });
    return () => {
      this.#push({ kind: 'restore', folder, children });
    };
  }

  /** The name being typed for the folder; null when none is. */
  nameDraft(id: FolderId): string | null {
    return this.#drafts.get(id) ?? null;
  }

  /** Keeps the name being typed, an empty one included, until it is cleared. */
  setNameDraft(id: FolderId, text: string): void {
    this.#drafts.set(id, text);
    this.#draftStorage.save(id, text);
  }

  clearNameDraft(id: FolderId): void {
    if (!this.#drafts.has(id)) return;
    this.#drafts.delete(id);
    this.#draftStorage.remove(id);
  }

  #pushAll(ops: readonly FolderOp[]): void {
    for (const op of ops) this.#push(op);
  }

  #push(op: FolderOp): void {
    this.#writes.push({ kind: 'folderOp', op });
  }
}
