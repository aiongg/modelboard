import { GatewayError } from '../ports/errors.ts';
import type { MachineId, Project, ProjectId } from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { ProjectGateway } from '../ports/projectGateway.ts';
import { ProjectsStore, type MachineProjects } from './projectsStore.svelte.ts';

const mac = 'mac' as MachineId;
const now = '2026-12-11T10:00:00.000Z';
const project = (path: string, tabIndex: number): Project =>
  ({
    id: crypto.randomUUID() as ProjectId,
    path,
    open: true,
    tabIndex,
    createdAt: now,
    lastOpenedAt: now,
  }) as Project;

it('shows this instance’s projects at once and keeps an offline machine’s last listing', async () => {
  const local = project('/home/me/here', 0);
  const remote = project('/Users/me/there', 0);
  const cache = new Map<string, MachineProjects>([
    [mac, { homeDir: '/Users/me', projects: [remote] }],
  ]);
  const storage: KeyedStorage<MachineProjects> = {
    loadAll: () => [...cache],
    save: (key, value) => void cache.set(key, value),
    remove: (key) => void cache.delete(key),
  };
  const gateway: ProjectGateway = {
    getMeta: (machine) =>
      machine
        ? Promise.reject(new GatewayError('mac is offline', true))
        : Promise.resolve({ homeDir: '/home/me', version: '1' }),
    // The machine never answers.
    listProjects: (machine) => (machine ? new Promise(() => undefined) : Promise.resolve([local])),
    openProject: vi.fn(),
    updateProject: vi.fn(),
    listDirs: vi.fn(),
    createDir: vi.fn(),
  };

  const store = new ProjectsStore(gateway, storage);
  store.setMachines([mac]);
  const slow = store.loadMachine(mac);
  await store.load();
  await slow;

  expect(store.loadState.kind).toBe('ready');
  expect(store.tabs.map((w) => w.id)).toEqual([local.id, remote.id]);
  expect(store.machineOf(remote.id)).toBe(mac);
  expect(store.pathOf(remote)).toBe('~/there');
  expect(cache.has(mac)).toBe(true);

  // A machine taken out of the list takes its projects along.
  store.setMachines([]);
  expect(store.tabs.map((w) => w.id)).toEqual([local.id]);
  expect(cache.has(mac)).toBe(false);
});

it('adds projects a feed lists that it missed, and leaves known tabs alone', () => {
  const known = project('/home/me/known', 0);
  const gateway = { getMeta: vi.fn(), listProjects: vi.fn() } as unknown as ProjectGateway;
  const store = new ProjectsStore(gateway);
  store.applyListed(null, [known]);
  const fresh = project('/home/me/fresh', 1);
  store.applyListed(null, [{ ...known, tabIndex: 5 }, fresh]);
  expect(store.tabs.map((w) => w.id)).toEqual([known.id, fresh.id]);
  expect(store.all.get(known.id)?.tabIndex).toBe(0);
});

it('makes tab labels unique only among projects of the same machine', async () => {
  const a = project('/home/me/a/cgui', 0);
  const b = project('/home/me/b/cgui', 1);
  const remote = project('/Users/me/a/cgui', 0);
  const storage: KeyedStorage<MachineProjects> = {
    loadAll: () => [[mac, { homeDir: '/Users/me', projects: [remote] }]],
    save: vi.fn(),
    remove: vi.fn(),
  };
  const gateway: ProjectGateway = {
    getMeta: () => Promise.resolve({ homeDir: '/home/me', version: '1' }),
    listProjects: () => Promise.resolve([a, b]),
    openProject: vi.fn(),
    updateProject: vi.fn(),
    listDirs: vi.fn(),
    createDir: vi.fn(),
  };
  const store = new ProjectsStore(gateway, storage);
  await store.load();

  expect(store.label(a)).toBe('a/cgui');
  expect(store.label(b)).toBe('b/cgui');
  expect(store.label(remote)).toBe('cgui');
});

it('shows folders that share a remote as one project, starting chats in this instance’s folder', async () => {
  const withRemote = (path: string, remotes: string[]): Project => ({
    ...project(path, 0),
    remotes,
  });
  const here = withRemote('/home/me/cgui', ['github.com/org/cgui']);
  const there = withRemote('/Users/me/cgui', ['github.com/me/cgui', 'github.com/org/cgui']);
  const gateway = {
    getMeta: () => Promise.resolve({ homeDir: '/home/me', version: '1' }),
    listProjects: (machine?: MachineId | null) => Promise.resolve(machine ? [there] : [here]),
  } as unknown as ProjectGateway;
  const store = new ProjectsStore(gateway);
  store.setMachines([mac]);
  await Promise.all([store.load(), store.loadMachine(mac)]);

  expect(store.shown.map((p) => p.id)).toEqual([store.primaryOf(here.id)]);
  expect(store.primaryOf(there.id)).toBe(here.id);
  expect(store.folderFor(there.id)).toBe(here.id);

  // Separating the other machine's folder shows it again.
  store.links = { [there.id]: 'separate' };
  expect(store.shown).toHaveLength(2);
});

it('takes a moved machine’s projects from this instance’s listing, still on that machine', async () => {
  const remote = project('/Users/me/there', 0);
  const cache = new Map<string, MachineProjects>([
    [mac, { homeDir: '/Users/me', projects: [remote] }],
  ]);
  const storage: KeyedStorage<MachineProjects> = {
    loadAll: () => [...cache],
    save: (key, value) => void cache.set(key, value),
    remove: (key) => void cache.delete(key),
  };
  const gateway: ProjectGateway = {
    getMeta: () => Promise.resolve({ homeDir: '/home/me', version: '1' }),
    listProjects: () => Promise.resolve([{ ...remote, machineId: mac }]),
    openProject: vi.fn(),
    updateProject: vi.fn(),
    listDirs: vi.fn(),
    createDir: vi.fn(),
  };

  // The page starts with the machine's cached listing; the hub's listing holds the same project.
  const store = new ProjectsStore(gateway, storage);
  await store.load();
  store.setMachines([]);

  expect(store.tabs.map((w) => w.id)).toEqual([remote.id]);
  expect(store.machineOf(remote.id)).toBeNull();
  expect(store.computerOf(remote.id)).toBe(mac);
  expect(store.pathOf(remote)).toBe('/Users/me/there');
});
