import type { HistoryChunk, HistoryHitGroup } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  conversationMarkdown,
  EMPTY_HISTORY_SEARCH,
  extendRange,
  highlightedRuns,
  historySearchParams,
  mergeHitGroups,
  historyProjectFolder,
} from './history.ts';

const group = (id: string, ...scores: number[]): HistoryHitGroup => ({
  id,
  title: id,
  project: null,
  worktree: null,
  account: null,
  start: null,
  hits: scores.map((score, seq) => ({
    ref: `${id}:${String(seq)}`,
    seq,
    ts: null,
    agent: null,
    snippet: { text: '', highlights: [] },
    score,
  })),
});

describe('mergeHitGroups', () => {
  it('interleaves machines by where each group falls within its own answer', () => {
    const merged = mergeHitGroups([
      { machine: null, conversations: [group('a1', 30), group('a2', 20), group('a3', 10)] },
      // Another scale entirely: only positions within the answer compare.
      { machine: 'laptop', conversations: [group('b1', -1), group('b2', -3, -2)] },
    ]);
    expect(merged.map((g) => g.key)).toEqual(['/a1', 'laptop/b1', '/a2', 'laptop/b2', '/a3']);
    expect(merged[1]?.machine).toBe('laptop');
  });

  it('keeps an answer of one group, and the same conversation on two machines apart', () => {
    const merged = mergeHitGroups([
      { machine: null, conversations: [group('same', 5)] },
      { machine: 'laptop', conversations: [group('same', 1)] },
    ]);
    expect(merged.map((g) => g.key)).toEqual(['/same', 'laptop/same']);
  });

  it('returns nothing for no answers', () => {
    expect(mergeHitGroups([{ machine: null, conversations: [] }])).toEqual([]);
  });
});

describe('highlightedRuns', () => {
  it('splits at the ranges and drops ranges it cannot use', () => {
    const runs = highlightedRuns({
      text: 'rate limits and rates',
      highlights: [
        [0, 4],
        [2, 6],
        [16, 21],
        [30, 40],
      ],
    });
    expect(runs).toEqual([
      { text: 'rate', hit: true },
      { text: ' limits and ', hit: false },
      { text: 'rates', hit: true },
    ]);
  });
});

describe('historySearchParams', () => {
  it('maps the screen input to a request, leaving out empty filters', () => {
    expect(historySearchParams({ ...EMPTY_HISTORY_SEARCH, query: '  ' })).toBeNull();
    expect(
      historySearchParams({
        ...EMPTY_HISTORY_SEARCH,
        query: ' rate limit ',
        mode: 'hybrid',
        project: '~/code/api',
        since: '2026-01-02',
        until: '2026-1-2',
        mainOnly: true,
      }),
    ).toEqual({
      q: 'rate limit',
      mode: 'hybrid',
      scope: 'main',
      project: '~/code/api',
      account: undefined,
      since: '2026-01-02',
      until: undefined,
    });
  });
});

describe('continuing from a conversation', () => {
  it('expands home-relative project keys', () => {
    expect(historyProjectFolder('~/code/api', '/home/u')).toBe('/home/u/code/api');
    expect(historyProjectFolder('~', '/home/u')).toBe('/home/u');
    expect(historyProjectFolder('/srv/app', '')).toBe('/srv/app');
    expect(historyProjectFolder('~/code', '')).toBeNull();
  });

  it('stretches a selection to the chunks picked', () => {
    expect(extendRange(extendRange(extendRange(null, 5), 2), 3)).toEqual({ from: 2, to: 5 });
  });

  it('writes the selected chunks with roles, joining messages cut between chunks', () => {
    const chunk = (seq: number, messages: HistoryChunk['messages']): HistoryChunk => ({
      seq,
      ts: null,
      open: false,
      messages,
      tools: {},
    });
    const text = conversationMarkdown(
      { id: 'c', title: 'Fix rates', project: null, start: null, end: null },
      [
        chunk(0, [{ role: 'owner', cont: false, text: 'skip me' }]),
        chunk(1, [
          { role: 'owner', cont: false, text: 'Fix the rates' },
          { role: 'claude', cont: false, text: 'Looking' },
        ]),
        chunk(2, [{ role: null, cont: true, text: 'at the table.' }]),
      ],
      { from: 1, to: 2 },
    );
    expect(text).not.toContain('skip me');
    expect(text).toContain('## You\n\nFix the rates\n\n## Claude\n\nLooking\n\nat the table.');
  });
});
