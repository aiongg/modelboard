import {
  applyFolderOp,
  byPosition,
  liveFolderTree,
  positionBetween,
  type FolderId,
  type FolderNode,
  type FolderOp,
  type FolderState,
  type FolderTree,
  type Project,
  type ProjectId,
} from '@modelboard/shared';
import { baseName } from './tabs.ts';

export type FolderViewNode =
  | {
      readonly kind: 'folder';
      readonly id: FolderId;
      readonly name: string;
      readonly parentId: FolderId | null;
      readonly children: readonly FolderViewNode[];
    }
  | {
      readonly kind: 'project';
      /** The project the tree holds: what a move names. The shown project for one not placed. */
      readonly id: ProjectId;
      /** The project to show: its group's primary. */
      readonly project: Project;
      readonly folderId: FolderId | null;
    };

/** The folders as shown: every shown project exactly once. */
export interface FolderView {
  /** Top-level folders. */
  readonly groups: readonly FolderViewNode[];
  /** Projects in no folder: the placed ones in order, then the rest by folder name. */
  readonly ungrouped: readonly FolderViewNode[];
}

const stateOf = (tree: FolderTree): FolderState => ({
  folders: tree.folders.map((f) => ({ ...f, deleted: false })),
  entries: tree.entries,
});

/** The server's tree with the pending ops applied, as the server will apply them. */
export const withFolderOps = (tree: FolderTree, ops: readonly FolderOp[]): FolderTree => {
  if (ops.length === 0) return tree;
  return liveFolderTree(ops.reduce(applyFolderOp, stateOf(tree)));
};

const sameFolderNode = (a: FolderNode, b: FolderNode): boolean =>
  a.kind === b.kind && a.id === b.id;

const nodeOf = (n: FolderViewNode): FolderNode =>
  n.kind === 'folder' ? { kind: 'folder', id: n.id } : { kind: 'project', id: n.id };

/**
 * The display of `tree` over the shown projects. An entry stands for the shown project its
 * group's primary is; the first one in tree order places it, and entries of projects not shown
 * are skipped.
 */
export const folderView = (
  tree: FolderTree,
  shown: readonly Project[],
  primaryOf: (id: ProjectId) => ProjectId,
): FolderView => {
  const projects = new Map(shown.map((p) => [p.id, p]));
  const placed = new Set<ProjectId>();
  const visited = new Set<FolderId>();

  const project = (projectId: ProjectId, folderId: FolderId | null): FolderViewNode[] => {
    const primary = projects.get(primaryOf(projectId));
    if (!primary || placed.has(primary.id)) return [];
    placed.add(primary.id);
    return [{ kind: 'project', id: projectId, project: primary, folderId }];
  };

  const childrenOf = (parentId: FolderId): FolderViewNode[] =>
    [
      ...tree.folders.filter((f) => f.parentId === parentId),
      ...tree.entries.filter((e) => e.folderId === parentId),
    ]
      .sort(byPosition)
      .flatMap((c) => ('id' in c ? folder(c) : project(c.projectId, parentId)));

  const folder = (f: FolderTree['folders'][number]): FolderViewNode[] => {
    // A loop in the parents would never end; a folder shows once at most.
    if (visited.has(f.id)) return [];
    visited.add(f.id);
    return [
      { kind: 'folder', id: f.id, name: f.name, parentId: f.parentId, children: childrenOf(f.id) },
    ];
  };

  const groups = tree.folders
    .filter((f) => f.parentId === null)
    .sort(byPosition)
    .flatMap(folder);
  const ungrouped = tree.entries
    .filter((e) => e.folderId === null)
    .sort(byPosition)
    .flatMap((e) => project(e.projectId, null));
  const rest = shown
    .filter((p) => !placed.has(p.id))
    .map((p) => ({ p, name: baseName(p.path) }))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.p.id < b.p.id ? -1 : 1))
    .map(({ p }): FolderViewNode => ({ kind: 'project', id: p.id, project: p, folderId: null }));
  return { groups, ungrouped: [...ungrouped, ...rest] };
};

/** The folder `id` in the view, at any depth. */
const findFolder = (
  nodes: readonly FolderViewNode[],
  id: FolderId,
): Extract<FolderViewNode, { kind: 'folder' }> | undefined => {
  for (const n of nodes) {
    if (n.kind !== 'folder') continue;
    if (n.id === id) return n;
    const inner = findFolder(n.children, id);
    if (inner) return inner;
  }
  return undefined;
};

/** Whether `id` is `ancestor` or lies inside it. */
const isWithin = (tree: FolderTree, id: FolderId | null, ancestor: FolderId): boolean => {
  const parents = new Map(tree.folders.map((f) => [f.id, f.parentId]));
  const seen = new Set<FolderId>();
  for (let at = id; at !== null && !seen.has(at); at = parents.get(at) ?? null) {
    if (at === ancestor) return true;
    seen.add(at);
  }
  return false;
};

/** False for a folder into itself or its own subfolder, or into a folder that isn't there. */
export const canMoveNode = (
  tree: FolderTree,
  node: FolderNode,
  parentId: FolderId | null,
): boolean => {
  if (parentId !== null && !tree.folders.some((f) => f.id === parentId)) return false;
  return node.kind === 'project' || !isWithin(tree, parentId, node.id);
};

/**
 * What `node` sits among when it is in `parentId`: the folder's children, or at the top level
 * the groups for a folder and the ungrouped projects for a project.
 */
const siblingsIn = (
  view: FolderView,
  parentId: FolderId | null,
  kind: FolderNode['kind'],
): readonly FolderViewNode[] => {
  if (parentId !== null) return findFolder(view.groups, parentId)?.children ?? [];
  return kind === 'folder' ? view.groups : view.ungrouped;
};

/** Where `node` sits in the tree; undefined for a project not placed. */
const placeOf = (
  tree: FolderTree,
  node: FolderNode,
): { parentId: FolderId | null; position: number } | undefined => {
  if (node.kind === 'folder') {
    const f = tree.folders.find((x) => x.id === node.id);
    return f && { parentId: f.parentId, position: f.position };
  }
  const e = tree.entries.find((x) => x.projectId === node.id);
  return e && { parentId: e.folderId, position: e.position };
};

/** The ops that keep a parent's order with whole-number positions: every child in the tree. */
const renumber = (
  tree: FolderTree,
  parentId: FolderId | null,
  kind: FolderNode['kind'],
): FolderOp[] => {
  const folders = tree.folders.filter((f) => f.parentId === parentId);
  const entries = tree.entries.filter((e) => e.folderId === parentId);
  const children =
    parentId !== null ? [...folders, ...entries] : kind === 'folder' ? folders : entries;
  return children.sort(byPosition).map((c, position) => ({
    kind: 'move',
    node: 'id' in c ? { kind: 'folder', id: c.id } : { kind: 'project', id: c.projectId },
    parentId,
    position,
  }));
};

/**
 * The ops that put `node` in `parentId` at `index` of `siblings` (the parent's shown children
 * without `node`). Projects not placed have no position: they show after the placed ones, so one
 * inserted after them gets them placed first, in the order shown. Siblings too close together to
 * fit a position between are renumbered first.
 */
const planInsert = (
  tree: FolderTree,
  node: FolderNode,
  parentId: FolderId | null,
  siblings: readonly FolderViewNode[],
  index: number,
): FolderOp[] => {
  const ops: FolderOp[] = [];
  let state = stateOf(tree);
  const push = (op: FolderOp): void => {
    ops.push(op);
    state = applyFolderOp(state, op);
  };
  const positionAt = (i: number): number | null => {
    const sibling = siblings[i];
    return sibling ? (placeOf(liveFolderTree(state), nodeOf(sibling))?.position ?? null) : null;
  };

  const placedCount = siblings.filter((s) => placeOf(tree, nodeOf(s)) !== undefined).length;
  let last = placedCount > 0 ? positionAt(placedCount - 1) : null;
  for (const sibling of siblings.slice(placedCount, index)) {
    const position = last === null ? 0 : last + 1;
    push({ kind: 'move', node: nodeOf(sibling), parentId, position });
    last = position;
  }

  let position = positionBetween(index > 0 ? positionAt(index - 1) : null, positionAt(index));
  if (position === undefined) {
    for (const op of renumber(liveFolderTree(state), parentId, node.kind)) push(op);
    position = positionBetween(index > 0 ? positionAt(index - 1) : null, positionAt(index)) ?? 0;
  }
  push({ kind: 'move', node, parentId, position });
  return ops;
};

/**
 * The ops that put `node` in `parentId` just before `before`, or last when `before` is null or
 * not there. Last among the ungrouped projects is after the placed ones, before those shown by
 * name. None when the move can't be made.
 */
export const planMove = (
  tree: FolderTree,
  view: FolderView,
  node: FolderNode,
  parentId: FolderId | null,
  before: FolderNode | null,
): FolderOp[] => {
  if (!canMoveNode(tree, node, parentId)) return [];
  const siblings = siblingsIn(view, parentId, node.kind).filter(
    (s) => !sameFolderNode(nodeOf(s), node),
  );
  let index = before ? siblings.findIndex((s) => sameFolderNode(nodeOf(s), before)) : -1;
  if (index < 0) {
    index = siblings.filter((s) => placeOf(tree, nodeOf(s)) !== undefined).length;
  }
  return planInsert(tree, node, parentId, siblings, index);
};

/** The ops that swap `node` with the sibling shown before (-1) or after (1) it. */
export const planShift = (
  tree: FolderTree,
  view: FolderView,
  node: FolderNode,
  dir: -1 | 1,
): FolderOp[] => {
  const parentId = placeOf(tree, node)?.parentId ?? null;
  const all = siblingsIn(view, parentId, node.kind);
  const at = all.findIndex((s) => sameFolderNode(nodeOf(s), node));
  const index = at + dir;
  if (at < 0 || index < 0 || index >= all.length) return [];
  const siblings = all.filter((s) => !sameFolderNode(nodeOf(s), node));
  return planInsert(tree, node, parentId, siblings, index);
};
