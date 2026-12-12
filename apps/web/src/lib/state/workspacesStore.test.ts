import { GatewayError } from '../ports/errors.ts';
import type { MachineId, Workspace, WorkspaceId } from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { WorkspaceGateway } from '../ports/workspaceGateway.ts';
import { WorkspacesStore, type MachineWorkspaces } from './workspacesStore.svelte.ts';

const mac = 'mac' as MachineId;
const now = '2026-12-11T10:00:00.000Z';
const workspace = (path: string, tabIndex: number): Workspace =>
  ({
    id: crypto.randomUUID() as WorkspaceId,
    path,
    open: true,
    tabIndex,
    createdAt: now,
    lastOpenedAt: now,
  }) as Workspace;

it('shows this instance’s workspaces at once and keeps an offline machine’s last listing', async () => {
  const local = workspace('/home/me/here', 0);
  const remote = workspace('/Users/me/there', 0);
  const cache = new Map<string, MachineWorkspaces>([
    [mac, { homeDir: '/Users/me', workspaces: [remote] }],
  ]);
  const storage: KeyedStorage<MachineWorkspaces> = {
    loadAll: () => [...cache],
    save: (key, value) => void cache.set(key, value),
    remove: (key) => void cache.delete(key),
  };
  const gateway: WorkspaceGateway = {
    getMeta: (machine) =>
      machine
        ? Promise.reject(new GatewayError('mac is offline', true))
        : Promise.resolve({ homeDir: '/home/me', version: '1' }),
    // The machine never answers.
    listWorkspaces: (machine) =>
      machine ? new Promise(() => undefined) : Promise.resolve([local]),
    openWorkspace: vi.fn(),
    updateWorkspace: vi.fn(),
    listDirs: vi.fn(),
    createDir: vi.fn(),
  };

  const store = new WorkspacesStore(gateway, storage);
  store.setMachines([mac]);
  const slow = store.loadMachine(mac);
  await store.load();
  await slow;

  expect(store.loadState.kind).toBe('ready');
  expect(store.tabs.map((w) => w.id)).toEqual([local.id, remote.id]);
  expect(store.machineOf(remote.id)).toBe(mac);
  expect(store.pathOf(remote)).toBe('~/there');
  expect(cache.has(mac)).toBe(true);

  // A machine taken out of the list takes its workspaces along.
  store.setMachines([]);
  expect(store.tabs.map((w) => w.id)).toEqual([local.id]);
  expect(cache.has(mac)).toBe(false);
});

it('adds workspaces a feed lists that it missed, and leaves known tabs alone', () => {
  const known = workspace('/home/me/known', 0);
  const gateway = { getMeta: vi.fn(), listWorkspaces: vi.fn() } as unknown as WorkspaceGateway;
  const store = new WorkspacesStore(gateway);
  store.applyListed(null, [known]);
  const fresh = workspace('/home/me/fresh', 1);
  store.applyListed(null, [{ ...known, tabIndex: 5 }, fresh]);
  expect(store.tabs.map((w) => w.id)).toEqual([known.id, fresh.id]);
  expect(store.all.get(known.id)?.tabIndex).toBe(0);
});

it('makes tab labels unique only among workspaces of the same machine', async () => {
  const a = workspace('/home/me/a/cgui', 0);
  const b = workspace('/home/me/b/cgui', 1);
  const remote = workspace('/Users/me/a/cgui', 0);
  const storage: KeyedStorage<MachineWorkspaces> = {
    loadAll: () => [[mac, { homeDir: '/Users/me', workspaces: [remote] }]],
    save: vi.fn(),
    remove: vi.fn(),
  };
  const gateway: WorkspaceGateway = {
    getMeta: () => Promise.resolve({ homeDir: '/home/me', version: '1' }),
    listWorkspaces: () => Promise.resolve([a, b]),
    openWorkspace: vi.fn(),
    updateWorkspace: vi.fn(),
    listDirs: vi.fn(),
    createDir: vi.fn(),
  };
  const store = new WorkspacesStore(gateway, storage);
  await store.load();

  expect(store.label(a)).toBe('a/cgui');
  expect(store.label(b)).toBe('b/cgui');
  expect(store.label(remote)).toBe('cgui');
});
