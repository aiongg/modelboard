import { z } from 'zod';
import { FolderId, ProjectId } from './ids.ts';

/**
 * The owner's folders of projects. A folder holds projects and other folders in an order the
 * owner sets; a top-level folder is a group. A project sits in at most one folder; one in none
 * is Ungrouped. Only the owner changes them, through `FolderOp`s, each safe to repeat.
 */

export const FOLDER_NAME_MAX = 80;
export const FolderName = z.string().trim().min(1).max(FOLDER_NAME_MAX);

export const ProjectFolder = z.object({
  id: FolderId,
  name: FolderName,
  /** Null: a top-level folder, a group. */
  parentId: FolderId.nullable(),
  /** Order among the parent's folders and projects, ascending; ties go by id. */
  position: z.number().finite(),
});
export type ProjectFolder = z.infer<typeof ProjectFolder>;

/**
 * Where a project sits: in `folderId`, or Ungrouped (null) at a place the owner chose.
 * Projects without an entry are Ungrouped after those with one. Holds the project that stood
 * for its linked group when it was placed; readers show that group's primary.
 */
export const FolderEntry = z.object({
  projectId: ProjectId,
  folderId: FolderId.nullable(),
  position: z.number().finite(),
});
export type FolderEntry = z.infer<typeof FolderEntry>;

/** Every live folder and every placed project. */
export const FolderTree = z.object({
  folders: z.array(ProjectFolder),
  entries: z.array(FolderEntry),
});
export type FolderTree = z.infer<typeof FolderTree>;

export const EMPTY_FOLDER_TREE: FolderTree = { folders: [], entries: [] };

export const FolderNode = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('folder'), id: FolderId }),
  z.object({ kind: z.literal('project'), id: ProjectId }),
]);
export type FolderNode = z.infer<typeof FolderNode>;

/**
 * A change to the folders. Each is safe to repeat: a create whose id exists (even deleted),
 * a rename to the current name, a move to where the node is, a delete of a deleted folder
 * change nothing. A move into a deleted folder lands in its nearest live ancestor; a move of a
 * folder into itself or its own subfolder changes nothing.
 */
export const FolderOp = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('create'), folder: ProjectFolder }),
  z.object({ kind: z.literal('rename'), folderId: FolderId, name: FolderName }),
  z.object({
    kind: z.literal('move'),
    node: FolderNode,
    parentId: FolderId.nullable(),
    position: z.number().finite(),
  }),
  /** Its folders and projects move up to its parent, where it was, in their order. */
  z.object({ kind: z.literal('delete'), folderId: FolderId }),
  /** Undoes a delete: the folder comes back as `folder`, and `children` move back into it. */
  z.object({
    kind: z.literal('restore'),
    folder: ProjectFolder,
    children: z.array(z.object({ node: FolderNode, position: z.number().finite() })).max(10_000),
  }),
]);
export type FolderOp = z.infer<typeof FolderOp>;

/** A folder as stored: a deleted one stays, so repeats and late moves still resolve. */
export interface StoredFolder extends ProjectFolder {
  readonly deleted: boolean;
}

/** Every folder, deleted ones included, and every entry. */
export interface FolderState {
  readonly folders: readonly StoredFolder[];
  readonly entries: readonly FolderEntry[];
}

/** The live part of `state`, as the API sends it. */
export const liveFolderTree = (state: FolderState): FolderTree => ({
  folders: state.folders
    .filter((f) => !f.deleted)
    .map(({ id, name, parentId, position }) => ({ id, name, parentId, position })),
  entries: [...state.entries],
});

/**
 * A position between two neighbours' (null: no neighbour on that side). Undefined when the two
 * are too close to tell a number between them apart; renumber the siblings then.
 */
export const positionBetween = (
  before: number | null,
  after: number | null,
): number | undefined => {
  if (before === null && after === null) return 0;
  if (before === null) return (after ?? 0) - 1;
  if (after === null) return before + 1;
  const mid = (before + after) / 2;
  return mid > before && mid < after ? mid : undefined;
};

type Positioned = { readonly position: number } & (
  { readonly id: string } | { readonly projectId: string }
);

const keyOf = (x: Positioned): string => ('id' in x ? x.id : x.projectId);

/** Ascending position, then id: the order of a parent's folders and projects. */
export const byPosition = (a: Positioned, b: Positioned): number =>
  a.position - b.position || (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0);

/** `id` itself if live, else its nearest live ancestor; null for the top level or an unknown id. */
const liveAncestor = (
  byId: ReadonlyMap<FolderId, StoredFolder>,
  id: FolderId | null,
): FolderId | null => {
  const seen = new Set<FolderId>();
  for (let at = id; at !== null;) {
    const folder = byId.get(at);
    if (!folder || seen.has(at)) return null;
    if (!folder.deleted) return at;
    seen.add(at);
    at = folder.parentId;
  }
  return null;
};

/** Whether `id` is `ancestor` or lies inside it. */
const isWithin = (
  byId: ReadonlyMap<FolderId, StoredFolder>,
  id: FolderId | null,
  ancestor: FolderId,
): boolean => {
  const seen = new Set<FolderId>();
  for (let at = id; at !== null && !seen.has(at); at = byId.get(at)?.parentId ?? null) {
    if (at === ancestor) return true;
    seen.add(at);
  }
  return false;
};

const isPlaced = (
  state: FolderState,
  node: FolderNode,
  parentId: FolderId,
  position: number,
): boolean => {
  const at =
    node.kind === 'project'
      ? state.entries.find((e) => e.projectId === node.id)
      : state.folders.find((f) => f.id === node.id);
  if (!at) return false;
  const parent = 'folderId' in at ? at.folderId : at.parentId;
  return parent === parentId && at.position === position;
};

const placeNode = (
  state: FolderState,
  byId: ReadonlyMap<FolderId, StoredFolder>,
  node: FolderNode,
  wantedParent: FolderId | null,
  position: number,
): FolderState => {
  const parentId = liveAncestor(byId, wantedParent);
  if (node.kind === 'project') {
    const current = state.entries.find((e) => e.projectId === node.id);
    if (current?.folderId === parentId && current.position === position) return state;
    const entry: FolderEntry = { projectId: node.id, folderId: parentId, position };
    return {
      ...state,
      entries: current
        ? state.entries.map((e) => (e === current ? entry : e))
        : [...state.entries, entry],
    };
  }
  const folder = byId.get(node.id);
  if (!folder || folder.deleted) return state;
  if (folder.parentId === parentId && folder.position === position) return state;
  if (isWithin(byId, parentId, folder.id)) return state;
  return {
    ...state,
    folders: state.folders.map((f) => (f === folder ? { ...f, parentId, position } : f)),
  };
};

/** `state` after `op`; the same object when the op changes nothing. */
export const applyFolderOp = (state: FolderState, op: FolderOp): FolderState => {
  const byId = new Map(state.folders.map((f) => [f.id, f]));
  switch (op.kind) {
    case 'create': {
      if (byId.has(op.folder.id)) return state;
      const parentId = liveAncestor(byId, op.folder.parentId);
      return { ...state, folders: [...state.folders, { ...op.folder, parentId, deleted: false }] };
    }
    case 'rename': {
      const folder = byId.get(op.folderId);
      if (!folder || folder.name === op.name) return state;
      return {
        ...state,
        folders: state.folders.map((f) => (f === folder ? { ...f, name: op.name } : f)),
      };
    }
    case 'move':
      return placeNode(state, byId, op.node, op.parentId, op.position);
    case 'delete': {
      const folder = byId.get(op.folderId);
      if (!folder || folder.deleted) return state;
      const parentId = liveAncestor(byId, folder.parentId);
      const childFolders = state.folders.filter((f) => !f.deleted && f.parentId === folder.id);
      const childEntries = state.entries.filter((e) => e.folderId === folder.id);
      const children = [...childFolders, ...childEntries].sort(byPosition);
      // The children fill the gap between the folder and its next sibling, in their order.
      const next = [
        ...state.folders.filter((f) => !f.deleted && f.parentId === parentId && f.id !== folder.id),
        ...state.entries.filter((e) => e.folderId === parentId),
      ]
        .filter((s) => byPosition(s, folder) > 0)
        .sort(byPosition)[0];
      const end = next?.position ?? folder.position + 1;
      const step = (end - folder.position) / (children.length + 1);
      const at = new Map<string, number>(
        children.map((c, i) => [keyOf(c), folder.position + step * (i + 1)]),
      );
      return {
        folders: state.folders.map((f) => {
          if (f === folder) return { ...f, deleted: true };
          const position = at.get(f.id);
          return position === undefined || f.deleted ? f : { ...f, parentId, position };
        }),
        entries: state.entries.map((e) => {
          const position = e.folderId === folder.id ? at.get(e.projectId) : undefined;
          return position === undefined ? e : { ...e, folderId: parentId, position };
        }),
      };
    }
    case 'restore': {
      const current = byId.get(op.folder.id);
      if (
        current &&
        !current.deleted &&
        current.name === op.folder.name &&
        current.parentId === liveAncestor(byId, op.folder.parentId) &&
        current.position === op.folder.position &&
        op.children.every((c) => isPlaced(state, c.node, current.id, c.position))
      ) {
        return state;
      }
      const restored: StoredFolder = {
        ...op.folder,
        parentId: liveAncestor(byId, op.folder.parentId),
        deleted: false,
      };
      if (restored.parentId !== null && isWithin(byId, restored.parentId, restored.id)) {
        return state;
      }
      let next: FolderState = {
        ...state,
        folders: current
          ? state.folders.map((f) => (f === current ? restored : f))
          : [...state.folders, restored],
      };
      for (const child of op.children) {
        const map = new Map(next.folders.map((f) => [f.id, f]));
        next = placeNode(next, map, child.node, restored.id, child.position);
      }
      return next;
    }
  }
};
