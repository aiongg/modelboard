import type { MachineId, Project, ProjectId } from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import type { ProjectGateway } from '../ports/projectGateway.ts';
import { ProjectsStore } from './projectsStore.svelte.ts';

const mac = 'mac' as MachineId;
const now = '2026-12-11T10:00:00.000Z';
const project = (path: string, tabIndex: number, machineId: MachineId | null = null): Project =>
  ({
    id: crypto.randomUUID() as ProjectId,
    path,
    open: true,
    tabIndex,
    createdAt: now,
    lastOpenedAt: now,
    machineId,
  }) as Project;

const gatewayOf = (projects: Project[]): ProjectGateway => ({
  getMeta: () => Promise.resolve({ homeDir: '/home/me', version: '1' }),
  listProjects: () => Promise.resolve(projects),
  openProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProjects: vi.fn(),
  listDirs: vi.fn(),
  createDir: vi.fn(),
});

it('lists every computer’s projects from the hub, each on its own computer', async () => {
  const local = project('/home/me/here', 1);
  const remote = project('/Users/me/there', 0, mac);
  const store = new ProjectsStore(gatewayOf([local, remote]));
  await store.load();

  expect(store.loadState.kind).toBe('ready');
  expect(store.tabs.map((w) => w.id)).toEqual([remote.id, local.id]);
  expect(store.computerOf(local.id)).toBeNull();
  expect(store.computerOf(remote.id)).toBe(mac);
  expect(store.pathOf(local)).toBe('~/here');
  // A machine's home folder is not known here.
  expect(store.pathOf(remote)).toBe('/Users/me/there');
});

it('adds projects a feed lists that it missed, and leaves known tabs alone', () => {
  const known = project('/home/me/known', 0);
  const store = new ProjectsStore(gatewayOf([]));
  store.applyListed([known]);
  const fresh = project('/home/me/fresh', 1);
  store.applyListed([{ ...known, tabIndex: 5 }, fresh]);
  expect(store.tabs.map((w) => w.id)).toEqual([known.id, fresh.id]);
  expect(store.all.get(known.id)?.tabIndex).toBe(0);
});

it('makes tab labels unique only among projects of the same computer', async () => {
  const a = project('/home/me/a/cgui', 0);
  const b = project('/home/me/b/cgui', 1);
  const remote = project('/Users/me/a/cgui', 2, mac);
  const store = new ProjectsStore(gatewayOf([a, b, remote]));
  await store.load();

  expect(store.label(a)).toBe('a/cgui');
  expect(store.label(b)).toBe('b/cgui');
  expect(store.label(remote)).toBe('cgui');
});

it('shows folders that share a remote as one project, starting chats in the hub’s folder', async () => {
  const here = { ...project('/home/me/cgui', 0), remotes: ['github.com/org/cgui'] };
  const there = {
    ...project('/Users/me/cgui', 1, mac),
    remotes: ['github.com/me/cgui', 'github.com/org/cgui'],
  };
  const store = new ProjectsStore(gatewayOf([here, there]));
  await store.load();

  expect(store.shown.map((p) => p.id)).toEqual([store.primaryOf(here.id)]);
  expect(store.primaryOf(there.id)).toBe(here.id);
  expect(store.folderFor(there.id)).toBe(here.id);

  // Separating the other machine's folder shows it again.
  store.links = { [there.id]: 'separate' };
  expect(store.shown).toHaveLength(2);
});

it('a deleted project shows nowhere but stays known, and comes back when deleting is refused', async () => {
  const main = { ...project('/home/me/app', 0), deletedAt: null, remotes: [] } as Project;
  const joined = { ...project('/home/me/app-2', 1), deletedAt: null, remotes: [] } as Project;
  const deleteProjects = vi.fn<ProjectGateway['deleteProjects']>();
  const gateway = { ...gatewayOf([main, joined]), deleteProjects };
  deleteProjects.mockRejectedValueOnce(new Error('2 open tasks'));
  deleteProjects.mockImplementationOnce((ids) =>
    Promise.resolve(
      ids.map(
        (id) => ({ ...(id === main.id ? main : joined), open: false, deletedAt: now }) as Project,
      ),
    ),
  );
  const store = new ProjectsStore(gateway);
  await store.load();
  store.links = { [joined.id]: main.id };

  await expect(store.deleteProject(main.id)).rejects.toThrow('2 open tasks');
  expect(store.shown.map((p) => p.id)).toEqual([main.id]);
  expect(store.tabs).toHaveLength(2);

  await store.deleteProject(main.id);
  expect(deleteProjects).toHaveBeenLastCalledWith([main.id, joined.id]);
  expect(store.shown).toEqual([]);
  expect(store.tabs).toEqual([]);
  expect(store.recent).toEqual([]);
  // Still known, so a search hit in its history resolves.
  expect(store.all.get(main.id)?.path).toBe('/home/me/app');
});

it('keys a grouped folder’s tasks by its own numbering, not the group’s', async () => {
  const remotes = ['github.com/org/libs'];
  const here = { ...project('/home/me/libs', 0), key: 'CL', taskKey: 'CL', remotes };
  const joined = {
    ...project('/Users/me/libs', 1, mac),
    key: 'CJ',
    taskKey: 'CL',
    numberingProjectId: here.id,
    remotes,
  };
  const own = { ...project('/Users/me/libs2', 2, mac), key: 'CF', taskKey: 'CF', remotes };
  const store = new ProjectsStore(gatewayOf([here, joined, own]));
  await store.load();

  expect(store.primaryOf(own.id)).toBe(here.id);
  expect(store.taskKeyOf(joined.id)).toBe('CL');
  expect(store.taskKeyOf(own.id)).toBe('CF');
});
