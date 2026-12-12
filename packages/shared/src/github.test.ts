import { describe, expect, it } from 'vitest';
import { GithubData, GithubItemsQuery } from './github.ts';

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
