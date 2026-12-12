import type { GithubItemInfo } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { NO_FILTER, groupItems, summaryGist, windowRows } from './github.ts';

const base = {
  url: '',
  author: null,
  labels: [],
  body: '',
  commentCount: 0,
  updatedAt: null,
};

const pr = (number: number, over: Partial<GithubItemInfo & { type: 'pull_request' }> = {}) =>
  ({
    ...base,
    number,
    title: `PR ${String(number)}`,
    type: 'pull_request',
    state: 'open',
    isDraft: false,
    headRefName: 'branch',
    headSha: null,
    additions: 0,
    deletions: 0,
    changedFiles: 0,
    reviewDecision: 'none',
    mergeable: 'mergeable',
    ci: { state: 'passing', failing: [] },
    ...over,
  }) as GithubItemInfo;

const issue = (number: number, over: Partial<GithubItemInfo & { type: 'issue' }> = {}) =>
  ({
    ...base,
    number,
    title: `Issue ${String(number)}`,
    type: 'issue',
    state: 'open',
    stateReason: null,
    assignees: [],
    closingPullRequests: [],
    ...over,
  }) as GithubItemInfo;

const infos = (...items: GithubItemInfo[]) => new Map(items.map((i) => [i.number, i]));

const summary = (groups: ReturnType<typeof groupItems>) =>
  groups.map((g) => `${g.id}:${g.entries.map((e) => String(e.number)).join(',')}`);

describe('groupItems', () => {
  const all = infos(
    pr(1, { ci: { state: 'failing', failing: ['test'] } }),
    pr(2, { isDraft: true, ci: { state: 'failing', failing: ['test'] } }),
    pr(3, { mergeable: 'conflicting' }),
    pr(4, { reviewDecision: 'changes_requested', state: 'merged' }),
    issue(5, { labels: [{ name: 'bug', color: 'ff0000' }] }),
    issue(6, { state: 'closed' }),
    pr(7, { reviewDecision: 'changes_requested' }),
    { type: 'missing', number: 8 },
    pr(10),
  );

  it('groups by what needs doing, keeping list order without update times', () => {
    expect(summary(groupItems([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], all, NO_FILTER))).toEqual([
      'attention:1,3,7',
      'open:5,8,9,10',
      'draft:2',
      'done:4,6',
    ]);
  });

  it('puts the most recently updated first within a group', () => {
    const dated = infos(
      issue(1, { updatedAt: '2026-01-01T00:00:00Z' }),
      issue(2),
      issue(3, { updatedAt: '2026-03-01T00:00:00Z' }),
    );
    expect(summary(groupItems([1, 2, 3], dated, NO_FILTER))).toEqual(['open:3,1,2']);
  });

  it('filters by text, kind and failing checks', () => {
    const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const filtered = (filter: Partial<typeof NO_FILTER>) =>
      summary(groupItems(numbers, all, { ...NO_FILTER, ...filter }));
    expect(filtered({ text: 'BUG' })).toEqual(['open:5']);
    expect(filtered({ text: '#10' })).toEqual(['open:10']);
    expect(filtered({ text: 'pr 3' })).toEqual(['attention:3']);
    expect(filtered({ kind: 'issue' })).toEqual(['open:5', 'done:6']);
    expect(filtered({ kind: 'pull_request', ciFailing: true })).toEqual(['attention:1', 'draft:2']);
  });
});

describe('windowRows', () => {
  const heights = Array.from({ length: 10 }, () => 40);

  it('renders the rows near the view and stands in for the rest', () => {
    // List starts at 100; the view shows 300..400, with 40 px either side.
    expect(windowRows(heights, 100, 300, 100, 40)).toEqual({
      start: 4,
      end: 9,
      before: 160,
      after: 40,
    });
  });

  it('renders nothing when the list is out of view', () => {
    expect(windowRows(heights, 1000, 0, 100, 0)).toEqual({
      start: 0,
      end: 0,
      before: 0,
      after: 400,
    });
    expect(windowRows(heights, 0, 1000, 100, 0)).toEqual({
      start: 10,
      end: 10,
      before: 400,
      after: 0,
    });
  });
});

describe('summaryGist', () => {
  it('takes the first sentence, keeping dots inside words and numbers', () => {
    expect(summaryGist(' Bumps v1.2 of the parser. Then more.\nBlocking: Nothing')).toBe(
      'Bumps v1.2 of the parser.',
    );
    expect(summaryGist('No full stop\nBlocking: CI')).toBe('No full stop');
    expect(summaryGist('Only one sentence.')).toBe('Only one sentence.');
  });
});
