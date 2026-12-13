import { newProjectId, newTaskId } from '@modelboard/shared';
import type { SearchHit } from '@modelboard/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchGateway } from '../ports/searchGateway.ts';
import { SearchStore } from './searchStore.svelte.ts';

const projectId = newProjectId();
const hit = (title: string): SearchHit => ({
  kind: 'task',
  id: newTaskId(),
  taskId: newTaskId(),
  projectId,
  title,
  snippet: '',
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('SearchStore', () => {
  it('asks once, 200 ms after the last keystroke', async () => {
    const search = vi.fn<SearchGateway['search']>().mockResolvedValue([hit('a')]);
    const store = new SearchStore({ search }, { machines: () => [null] });
    store.set('l', null);
    await vi.advanceTimersByTimeAsync(150);
    store.set('lo', null);
    await vi.advanceTimersByTimeAsync(150);
    expect(search).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0]?.slice(0, 3)).toEqual([null, 'lo', undefined]);
    expect(store.hits.map((h) => h.title)).toEqual(['a']);
    expect(store.pending).toBe(false);
  });

  it('clears at once for an empty query, and keeps the other machines when one fails', async () => {
    const search = vi
      .fn<SearchGateway['search']>()
      .mockImplementation((machine) =>
        machine === null ? Promise.resolve([hit('here')]) : Promise.reject(new Error('offline')),
      );
    const store = new SearchStore({ search }, { machines: () => [null, 'm1' as never] });
    store.set('x', null);
    await vi.advanceTimersByTimeAsync(250);
    expect(store.hits.map((h) => h.title)).toEqual(['here']);
    store.set('  ', null);
    expect(store.hits).toEqual([]);
  });
});
