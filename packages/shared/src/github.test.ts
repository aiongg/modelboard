import { describe, expect, it } from 'vitest';
import { GithubData, GithubDetailQuery, GithubDetailResponse, GithubItemsQuery } from './github.ts';

describe('GithubItemsQuery', () => {
  it('reads a repo and comma-separated numbers', () => {
    expect(GithubItemsQuery.parse({ repo: 'o-w_n/re.po', numbers: '3,12' })).toEqual({
      repo: 'o-w_n/re.po',
      numbers: [3, 12],
    });
    expect(GithubItemsQuery.parse({ repo: 'a/b', numbers: '' }).numbers).toEqual([]);
  });

  it.each(['', 'owner', 'a/b/c', 'a b/c', 'a/b;rm', '-f/x y', 'a/b\n', 'https://github.com/a/b'])(
    'rejects the repo %j',
    (repo) => {
      expect(GithubItemsQuery.safeParse({ repo, numbers: '1' }).success).toBe(false);
      expect(GithubData.safeParse({ repo, items: [1] }).success).toBe(false);
    },
  );

  it.each(['0', '-1', '1.5', 'x', '1,,2', '1,a', '1e3', ' 1'])('rejects the numbers %j', (n) => {
    expect(GithubItemsQuery.safeParse({ repo: 'a/b', numbers: n }).success).toBe(false);
  });

  it('allows at most 30 numbers', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
    expect(GithubData.safeParse({ repo: 'a/b', items: many(30) }).success).toBe(true);
    expect(GithubData.safeParse({ repo: 'a/b', items: many(31) }).success).toBe(false);
  });
});

describe('GithubDetailResponse', () => {
  it('fills fields an older server does not send, and reads unknown states', () => {
    const parsed = GithubDetailResponse.parse({
      ok: true,
      fetchedAt: '2026-01-01T00:00:00Z',
      detail: {
        number: 4,
        type: 'pull_request',
        body: 'b',
        checks: [{ name: 'ci', state: 'queued' }],
        reviews: [{ author: null, state: 'new_state', body: '', submittedAt: null }],
      },
    });
    expect(parsed.ok && parsed.detail).toEqual({
      number: 4,
      type: 'pull_request',
      body: 'b',
      updatedAt: null,
      commentCount: 0,
      comments: [],
      reviews: [{ author: null, state: 'commented', body: '', submittedAt: null }],
      checks: [{ name: 'ci', state: 'pending', url: null }],
    });
  });

  it('reads the number from a query string', () => {
    expect(GithubDetailQuery.parse({ repo: 'a/b', number: '12' })).toEqual({
      repo: 'a/b',
      number: 12,
    });
    for (const n of ['0', '-1', '1.5', '1e3', ' 1', '']) {
      expect(GithubDetailQuery.safeParse({ repo: 'a/b', number: n }).success).toBe(false);
    }
  });
});
