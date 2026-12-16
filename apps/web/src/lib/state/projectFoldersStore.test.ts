import {
  applyFolderOp,
  EMPTY_FOLDER_TREE,
  liveFolderTree,
  type FolderState,
  type Project,
  type ProjectId,
} from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import type { TaskWrite } from '../core/taskWrites.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { ProjectFolderGateway } from '../ports/projectFolderGateway.ts';
import type { ProjectGateway } from '../ports/projectGateway.ts';
import type { BoardSlotGateway, TaskGateway } from '../ports/taskGateway.ts';
import type { QueuedWrite } from '../sync/writeQueue.ts';
import { PendingWrites } from './pendingWrites.svelte.ts';
import { ProjectFoldersStore, type FolderViewNode } from './projectFoldersStore.svelte.ts';
import { ProjectsStore } from './projectsStore.svelte.ts';
import { taskWriteSender } from './taskWriteSender.ts';

const memory = <T>(): KeyedStorage<T> => {
  const records = new Map<string, T>();
  return {
    loadAll: () => [...records],
    save: (key, value) => void records.set(key, value),
    remove: (key) => void records.delete(key),
  };
};

const now = '2026-12-11T10:00:00.000Z';
const project = (path: string): Project =>
  ({
    id: crypto.randomUUID() as ProjectId,
    path,
    remotes: [] as string[],
    open: true,
    tabIndex: 0,
    machineId: null,
    deletedAt: null,
    createdAt: now,
    lastOpenedAt: now,
  }) as Project;

const names = (nodes: readonly FolderViewNode[]): unknown[] =>
  nodes.map((n) =>
    n.kind === 'folder' ? { [n.name]: names(n.children) } : n.project.path.split('/').at(-1),
  );

/** A server that never answers, or one that applies each op as the real one does. */
const neverAnswers = (): ProjectFolderGateway => ({
  getTree: () => Promise.resolve(EMPTY_FOLDER_TREE),
  apply: () => new Promise(() => undefined),
});
const server = (): ProjectFolderGateway => {
  let state: FolderState = { folders: [], entries: [] };
  return {
    getTree: () => Promise.resolve(liveFolderTree(state)),
    apply: (op) => {
      state = applyFolderOp(state, op);
      return Promise.resolve(liveFolderTree(state));
    },
  };
};

const setup = (
  journal: KeyedStorage<QueuedWrite<TaskWrite>>,
  drafts: KeyedStorage<string>,
  gateway: ProjectFolderGateway,
  shown: readonly Project[],
) => {
  const projects = new ProjectsStore({} as ProjectGateway);
  for (const p of shown) projects.all.set(p.id, p);
  const writes: PendingWrites = new PendingWrites(
    journal,
    taskWriteSender({} as TaskGateway, {} as BoardSlotGateway, gateway, {
      task: vi.fn(),
      merged: vi.fn(),
      agent: vi.fn(),
      accountSwitched: vi.fn(),
      ask: vi.fn(),
      slots: vi.fn(),
      folders: (tree) => {
        store.replace(tree);
      },
    }),
    vi.fn(),
  );
  const store: ProjectFoldersStore = new ProjectFoldersStore({
    gateway,
    writes,
    projects,
    nameDrafts: drafts,
  });
  return { store, writes };
};

it('shows folder changes at once, keeps them over a reload, and undoes a delete', async () => {
  const [api, web, docs] = [project('/src/api'), project('/src/web'), project('/src/docs')];
  const shown = [api, web, docs];
  const journal = memory<QueuedWrite<TaskWrite>>();
  const drafts = memory<string>();

  const first = setup(journal, drafts, neverAnswers(), shown);
  await first.store.load();
  first.writes.start();
  const work = first.store.createFolder(null, '  Work ');
  const sub = first.store.createFolder(work, 'Sub');
  first.store.move({ kind: 'project', id: web.id }, work);
  first.store.move({ kind: 'project', id: api.id }, work, { kind: 'folder', id: sub });
  first.store.setNameDraft(sub, '');
  const expected = {
    groups: [{ Work: ['api', { Sub: [] }, 'web'] }],
    ungrouped: ['docs'],
  };
  expect({
    groups: names(first.store.view.groups),
    ungrouped: names(first.store.view.ungrouped),
  }).toEqual(expected);
  expect(first.store.tree.folders.map((f) => f.name)).toEqual(['Work', 'Sub']);
  first.writes.dispose();

  // A reload: the ops not answered yet still show, and so does the draft.
  const second = setup(journal, drafts, server(), shown);
  await second.store.load();
  const pending = second.store.view;
  expect(names(pending.groups)).toEqual(expected.groups);
  expect(second.store.nameDraft(sub)).toBe('');
  expect(second.store.nameDraft(work)).toBeNull();

  second.writes.start();
  await vi.waitFor(() => {
    expect(second.writes.pending).toEqual([]);
  });
  expect(second.store.view).toEqual(pending);

  const undo = second.store.remove(work);
  expect(names(second.store.view.groups)).toEqual([{ Sub: [] }]);
  expect(names(second.store.view.ungrouped)).toEqual(['api', 'web', 'docs']);
  undo();
  expect(second.store.view).toEqual(pending);
  await vi.waitFor(() => {
    expect(second.writes.pending).toEqual([]);
  });
  expect(second.store.view).toEqual(pending);
});
