import type { ListDirsResponse } from '@modelboard/shared';
import { expect, it } from 'vitest';
import { GatewayError } from '../ports/errors.ts';
import type { WorkspaceGateway } from '../ports/workspaceGateway.ts';
import { FoldersStore } from './foldersStore.svelte.ts';
import { WorkspacesStore } from './workspacesStore.svelte.ts';

const dir = (path: string) => ({ path, parent: null, entries: [] }) as ListDirsResponse;

const setup = () => {
  const pending = new Map<string, { resolve: (r: ListDirsResponse) => void; reject: () => void }>();
  const gateway = {
    listDirs: (path?: string) =>
      new Promise<ListDirsResponse>((resolve, reject) => {
        pending.set(path ?? '~', {
          resolve,
          reject: () => {
            reject(new GatewayError('Not allowed', false));
          },
        });
      }),
    createDir: () => Promise.reject(new GatewayError('Folder exists', false)),
  } as unknown as WorkspaceGateway;
  return { pending, folders: new FoldersStore(gateway, new WorkspacesStore(gateway)) };
};

it('shows only the picker’s latest listing, and why a new folder failed', async () => {
  const { pending, folders } = setup();
  const older = folders.list('/a', null);
  const newer = folders.list('/b', null);
  pending.get('/b')?.resolve(dir('/b'));
  pending.get('/a')?.resolve(dir('/a'));
  expect(await newer).toBe(true);
  expect(await older).toBe(false);
  expect(folders.listing?.path).toBe('/b');
  expect(folders.loading).toBe(false);

  expect(await folders.createDir('x', null)).toBeNull();
  expect(folders.error).toBe('Folder exists');
});

it('lists each folder once while omni-search is open and drops answers after it closes', async () => {
  const { pending, folders } = setup();
  folders.listOnce(['/a', '/b']);
  folders.listOnce(['/a']);
  expect(pending.size).toBe(2);
  pending.get('/a')?.resolve(dir('/a'));
  pending.get('/b')?.reject();
  await Promise.resolve();
  await Promise.resolve();
  expect(folders.listed.get('/a')).toEqual(dir('/a'));
  expect(folders.listed.get('/b')).toBeNull();

  folders.endSearch();
  folders.listOnce(['/c']);
  folders.endSearch();
  pending.get('/c')?.resolve(dir('/c'));
  await Promise.resolve();
  expect(folders.listed.size).toBe(0);
});
