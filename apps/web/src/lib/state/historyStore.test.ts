import type { HistorySearchParams, HistorySearchResponse, MachineId } from '@modelboard/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HistorySearchInput } from '../core/history.ts';
import { GatewayError } from '../ports/errors.ts';
import type { HistoryGateway } from '../ports/historyGateway.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { HistoryStore } from './historyStore.svelte.ts';

const memoryStorage = <T>(): KeyedStorage<T> & { map: Map<string, T> } => {
  const map = new Map<string, T>();
  return {
    map,
    loadAll: () => [...map],
    save: (key, value) => map.set(key, value),
    remove: (key) => map.delete(key),
  };
};

const answer = (query: string, id: string): HistorySearchResponse => ({
  query,
  mode: 'fts',
  note: null,
  indexedAt: null,
  conversations: [
    {
      id,
      title: id,
      project: null,
      worktree: null,
      account: null,
      start: null,
      hits: [],
    },
  ],
});

interface Call {
  machine: MachineId | null;
  params: HistorySearchParams;
  resolve: (r: HistorySearchResponse) => void;
  reject: (e: unknown) => void;
}

const fakeGateway = () => {
  const calls: Call[] = [];
  const gateway = {
    search: (machine: MachineId | null, params: HistorySearchParams) =>
      new Promise<HistorySearchResponse>((resolve, reject) => {
        calls.push({ machine, params, resolve, reject });
      }),
  } as unknown as HistoryGateway;
  return { gateway, calls };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('HistoryStore', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the query and filters across a reload', () => {
    const storage = memoryStorage<HistorySearchInput>();
    const { gateway } = fakeGateway();
    const first = new HistoryStore(gateway, storage, { machines: () => [null] });
    first.set({ query: 'rate lim' });
    first.set({ mode: 'vec', project: '~/code/api', mainOnly: true });
    first.dispose();

    const reloaded = new HistoryStore(gateway, storage, { machines: () => [null] });
    expect(reloaded.input).toMatchObject({
      query: 'rate lim',
      mode: 'vec',
      project: '~/code/api',
      mainOnly: true,
    });
  });

  it('searches once typing pauses, on every machine, and ignores stale answers', async () => {
    const { gateway, calls } = fakeGateway();
    const store = new HistoryStore(gateway, memoryStorage(), {
      machines: () => [null, 'laptop'],
      debounceMs: 300,
    });
    store.set({ query: 'ra' });
    store.set({ query: 'rate' });
    vi.advanceTimersByTime(299);
    expect(calls).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(calls.map((c) => [c.machine, c.params.q])).toEqual([
      [null, 'rate'],
      ['laptop', 'rate'],
    ]);

    // The laptop answers first; this instance never holds it up.
    calls[1]?.resolve(answer('rate', 'b'));
    vi.useRealTimers();
    await settle();
    expect(store.results.map((g) => g.key)).toEqual(['laptop/b']);
    expect(store.searching).toBe(true);

    store.set({ mainOnly: true });
    calls[0]?.resolve(answer('rate', 'stale'));
    calls[2]?.reject(new GatewayError('No history index yet', true, { code: 'unavailable' }));
    calls[3]?.resolve(answer('rate', 'b'));
    await settle();
    expect(store.results.map((g) => g.key)).toEqual(['laptop/b']);
    expect(store.notes).toEqual([{ machine: null, text: 'No history index yet', failed: true }]);
    expect(store.answered).toBe(1);
    store.dispose();
  });
});

it('shows only the last Similar request asked', async () => {
  const pending: ((r: HistorySearchResponse) => void)[] = [];
  const gateway = {
    similar: () =>
      new Promise<HistorySearchResponse>((resolve) => {
        pending.push(resolve);
      }),
  } as unknown as HistoryGateway;
  const store = new HistoryStore(gateway, memoryStorage(), { machines: () => [null] });
  const similar = store.similarSearch();

  const first = similar.show(null, 'a:1');
  const second = similar.show(null, 'b:2');
  expect(similar.open).toBe(true);
  pending[1]?.(answer('', 'newer'));
  pending[0]?.(answer('', 'older'));
  await Promise.all([first, second]);
  expect(similar.groups?.map((g) => g.key)).toEqual(['/newer']);
  expect(similar.error).toBeNull();
});
