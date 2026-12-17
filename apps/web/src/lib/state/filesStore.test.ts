import { newProjectId, type FileStat, type SearchFilesResponse } from '@modelboard/shared';
import { describe, expect, it, vi } from 'vitest';
import { GatewayError } from '../ports/errors.ts';
import type { FileGateway } from '../ports/fileGateway.ts';
import { FilesStore } from './filesStore.svelte.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const fakeGateway = () => {
  let mtime = 1;
  let text = 'one';
  let failing = false;
  const searches: { query: string; signal: AbortSignal | undefined }[] = [];
  const read = vi.fn(() =>
    Promise.resolve({ kind: 'text' as const, size: text.length, mtime, text }),
  );
  const gateway: FileGateway = {
    stat: vi.fn(() =>
      failing
        ? Promise.reject(new GatewayError('offline', true))
        : Promise.resolve<FileStat>({ kind: 'file', size: text.length, mtime }),
    ),
    read,
    list: vi.fn(() => Promise.resolve([])),
    all: vi.fn(() => Promise.resolve({ paths: ['a.ts'], truncated: false })),
    search: (_projectId, query, _caseSensitive, signal) => {
      searches.push({ query, signal });
      return new Promise<SearchFilesResponse>(() => undefined);
    },
    rawUrl: (_projectId, path) => `/raw?path=${path}`,
    downloadUrl: (_projectId, path) => `/raw?path=${path}&download=1`,
  };
  return {
    gateway,
    read,
    searches,
    edit: (next: string) => {
      text = next;
      mtime++;
    },
    fail: (on: boolean) => {
      failing = on;
    },
  };
};

describe('FilesStore', () => {
  it('reads a file once for any number of asks, keeps it when a read fails, and reads it again when it changed on disk', async () => {
    const fake = fakeGateway();
    const store = new FilesStore(newProjectId(), fake.gateway);

    void store.load('a.ts');
    void store.load('a.ts');
    expect(store.file('a.ts').loading).toBe(true);
    await settle();
    expect(fake.read).toHaveBeenCalledTimes(1);
    const first = store.file('a.ts').data;
    expect(first?.kind === 'file' && first.content.text).toBe('one');

    fake.fail(true);
    await store.load('a.ts');
    expect(store.file('a.ts')).toMatchObject({ data: first, loading: false, error: 'offline' });

    fake.fail(false);
    expect(await store.check('a.ts')).toBe(false);
    fake.edit('two');
    expect(await store.check('a.ts')).toBe(true);
    await settle();
    const second = store.file('a.ts').data;
    expect(second?.kind === 'file' && second.content.text).toBe('two');
    expect(store.file('a.ts').error).toBeNull();
  });

  it('runs one text search for every view showing it, and cancels it when the last one stops', () => {
    const fake = fakeGateway();
    const store = new FilesStore(newProjectId(), fake.gateway);

    const releaseA = store.search('needle', false);
    const releaseB = store.search('needle', false);
    expect(fake.searches).toHaveLength(1);
    expect(store.textSearch('needle', false).loading).toBe(true);

    releaseA();
    releaseA();
    expect(fake.searches[0]?.signal?.aborted).toBe(false);
    releaseB();
    expect(fake.searches[0]?.signal?.aborted).toBe(true);
    expect(store.textSearch('needle', false).loading).toBe(false);

    store.search('needle', false);
    expect(fake.searches).toHaveLength(2);
  });
});
