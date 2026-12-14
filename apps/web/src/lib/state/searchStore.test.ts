import { newProjectId, newTaskId } from '@modelboard/shared';
import type { SearchHit } from '@modelboard/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HistoryGateway } from '../ports/historyGateway.ts';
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

const noHistory = (): Pick<HistoryGateway, 'search'> => ({
  search: vi.fn<HistoryGateway['search']>().mockRejectedValue(new Error('unavailable')),
});
const asHistory = (g: Pick<HistoryGateway, 'search'>) => g as HistoryGateway;

describe('SearchStore', () => {
  it('asks once, 200 ms after the last keystroke', async () => {
    const search = vi.fn<SearchGateway['search']>().mockResolvedValue([hit('a')]);
    const store = new SearchStore({ search }, asHistory(noHistory()), { machines: () => [null] });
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
    const store = new SearchStore({ search }, asHistory(noHistory()), {
      machines: () => [null, 'm1'],
    });
    store.set('x', null);
    await vi.advanceTimersByTimeAsync(250);
    expect(store.hits.map((h) => h.title)).toEqual(['here']);
    store.set('  ', null);
    expect(store.hits).toEqual([]);
  });

  it('adds the best passage of each conversation, asked in meaning mode, without the model in tests', async () => {
    const search = vi.fn<SearchGateway['search']>().mockResolvedValue([hit('a')]);
    const historySearch = vi.fn<HistoryGateway['search']>().mockResolvedValue({
      query: 'cache',
      mode: 'hybrid',
      note: null,
      indexedAt: null,
      conversations: [
        {
          id: 'c1',
          title: 'Audio cache',
          project: null,
          worktree: null,
          account: null,
          start: null,
          hits: [
            {
              ref: '0123456789abcdef0123456789abcdef0123:7',
              seq: 7,
              ts: null,
              agent: null,
              snippet: { text: 'the cache keeps audio', highlights: [[4, 9]] },
              score: 1,
            },
          ],
        },
      ],
    });
    const store = new SearchStore({ search }, asHistory({ search: historySearch }), {
      machines: () => [null],
    });
    store.set('cache', null);
    await vi.advanceTimersByTimeAsync(250);
    expect(historySearch.mock.calls[0]?.[1]).toMatchObject({ q: 'cache', mode: 'hybrid' });
    expect(store.passages).toMatchObject([
      { machine: null, conversationId: '0123456789abcdef0123456789abcdef0123', seq: 7 },
    ]);
    expect(store.pending).toBe(false);
  });
});
