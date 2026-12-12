import { GithubItemInfo, GithubItemsResponse } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { makeGithubUseCases } from '../src/application/github.ts';
import { CachedGithub } from '../src/infrastructure/cached-github.ts';
import { GhCliGithub } from '../src/infrastructure/gh-cli-github.ts';
import { mapGraphqlResponse } from '../src/infrastructure/github-graphql.ts';

const label = { name: 'bug', color: 'd73a4a' };

/** The shape `gh api graphql` prints for one issue, one PR and an unknown number. */
const fixture = {
  data: {
    repository: {
      i1: {
        __typename: 'Issue',
        number: 1,
        title: 'Crash on start',
        url: 'https://github.com/o/r/issues/1',
        body: 'x'.repeat(2_500),
        updatedAt: '2026-03-04T05:06:07Z',
        author: { login: 'ann' },
        labels: { nodes: [label] },
        comments: { totalCount: 4 },
        state: 'CLOSED',
        stateReason: 'COMPLETED',
        assignees: { nodes: [{ login: 'bob' }] },
        closedByPullRequestsReferences: {
          nodes: [
            { number: 2, url: 'https://github.com/o/r/pull/2', state: 'MERGED', merged: true },
          ],
        },
      },
      i2: {
        __typename: 'PullRequest',
        number: 2,
        title: 'Fix crash',
        url: 'https://github.com/o/r/pull/2',
        body: '',
        updatedAt: '2026-03-05T00:00:00Z',
        author: null,
        labels: { nodes: [] },
        comments: { totalCount: 0 },
        state: 'OPEN',
        isDraft: true,
        reviewDecision: 'CHANGES_REQUESTED',
        headRefName: 'fix-crash',
        headRefOid: 'abc123',
        additions: 12,
        deletions: 3,
        changedFiles: 2,
        mergeable: 'CONFLICTING',
        commits: {
          nodes: [
            {
              commit: {
                statusCheckRollup: {
                  state: 'FAILURE',
                  contexts: {
                    nodes: [
                      {
                        __typename: 'CheckRun',
                        name: 'test',
                        conclusion: 'FAILURE',
                        status: 'COMPLETED',
                      },
                      {
                        __typename: 'CheckRun',
                        name: 'lint',
                        conclusion: 'SUCCESS',
                        status: 'COMPLETED',
                      },
                      { __typename: 'StatusContext', context: 'ci/deploy', state: 'ERROR' },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
      i3: null,
    },
  },
  errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to an issue or pull request' }],
};

describe('mapGraphqlResponse', () => {
  it('maps issues, pull requests and unknown numbers in the order asked', () => {
    const items = mapGraphqlResponse(fixture, [2, 3, 1]);
    expect(items.map((i) => i.number)).toEqual([2, 3, 1]);
    expect(items[0]).toMatchObject({
      type: 'pull_request',
      state: 'open',
      isDraft: true,
      author: null,
      reviewDecision: 'changes_requested',
      mergeable: 'conflicting',
      headRefName: 'fix-crash',
      headSha: 'abc123',
      additions: 12,
      deletions: 3,
      changedFiles: 2,
      commentCount: 0,
      updatedAt: '2026-03-05T00:00:00Z',
      ci: { state: 'failing', failing: ['test', 'ci/deploy'] },
    });
    expect(items[1]).toEqual({ type: 'missing', number: 3 });
    expect(items[2]).toMatchObject({
      type: 'issue',
      state: 'closed',
      stateReason: 'COMPLETED',
      assignees: ['bob'],
      labels: [label],
      closingPullRequests: [{ number: 2, state: 'merged' }],
      commentCount: 4,
      updatedAt: '2026-03-04T05:06:07Z',
    });
    expect(items[2] && 'body' in items[2] ? items[2].body : '').toHaveLength(2_000);
  });

  it('produces items the client accepts, and fills fields older servers do not send', () => {
    const items = mapGraphqlResponse(fixture, [1, 2, 3]);
    const parsed = GithubItemsResponse.parse({
      ok: true,
      items,
      fetchedAt: '2026-01-01T00:00:00Z',
    });
    expect(parsed.ok && parsed.items).toEqual(items);

    const old = { ...items[1], headSha: undefined, additions: undefined, updatedAt: undefined };
    expect(GithubItemInfo.parse(old)).toMatchObject({
      headSha: null,
      additions: 0,
      updatedAt: null,
    });
  });

  it('reports a missing repository with the message GitHub gave', () => {
    const missing = {
      data: { repository: null },
      errors: [{ message: "Could not resolve to a Repository with the name 'o/x'." }],
    };
    expect(() => mapGraphqlResponse(missing, [1])).toThrow(/Could not resolve to a Repository/);
  });
});

describe('GhCliGithub', () => {
  it('refuses a bad repo before running anything', async () => {
    const gh = new GhCliGithub('/nonexistent/gh');
    await expect(gh.items('not a repo', [1], '/')).rejects.toThrow();
    await expect(gh.items('a/b', [0], '/')).rejects.toThrow();
  });

  it('says so when gh is not installed', async () => {
    const result = await new GhCliGithub('/nonexistent/gh').items('a/b', [1], '/');
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toMatch(/not installed/);
  });
});

describe('CachedGithub', () => {
  const answer = (numbers: readonly number[]): GithubItemsResponse => ({
    ok: true,
    fetchedAt: '2026-01-01T00:00:00.000Z',
    items: numbers.map((number) => ({ type: 'missing', number })),
  });

  const setup = (reply: (n: readonly number[]) => GithubItemsResponse = answer) => {
    const calls: [string, readonly number[], string][] = [];
    let now = 1_000;
    const cache = new CachedGithub(
      {
        items: (repo, numbers, cwd) => {
          calls.push([repo, numbers, cwd]);
          return Promise.resolve(reply(numbers));
        },
      },
      30_000,
      () => now,
    );
    return { cache, calls, advance: (ms: number) => (now += ms) };
  };

  it('shares one call between requests for the same repo and numbers, in any order', async () => {
    const { cache, calls, advance } = setup();
    const first = await cache.items('O/R', [2, 1], '/w');
    const second = await cache.items('o/r', [1, 2], '/w');
    expect(calls).toHaveLength(1);
    expect(first.ok && first.items.map((i) => i.number)).toEqual([2, 1]);
    expect(second.ok && second.items.map((i) => i.number)).toEqual([1, 2]);

    advance(29_000);
    await cache.items('o/r', [1, 2], '/w');
    expect(calls).toHaveLength(1);
    advance(1_000);
    await cache.items('o/r', [1, 2], '/w');
    expect(calls).toHaveLength(2);
    await cache.items('o/r', [1], '/w');
    expect(calls).toHaveLength(3);
  });

  it('keeps results of different folders apart and passes the folder on', async () => {
    const { cache, calls } = setup();
    await cache.items('a/b', [1], '/one');
    await cache.items('a/b', [1], '/two');
    await cache.items('a/b', [1], '/one');
    expect(calls.map((c) => c[2])).toEqual(['/one', '/two']);
  });

  it('shares a call that is still running, and does not keep failures', async () => {
    let fail = true;
    const { cache, calls } = setup(() => (fail ? { ok: false, message: 'offline' } : answer([1])));
    await Promise.all([cache.items('a/b', [1], '/w'), cache.items('a/b', [1], '/w')]);
    expect(calls).toHaveLength(1);
    await Promise.resolve();
    fail = false;
    expect((await cache.items('a/b', [1], '/w')).ok).toBe(true);
    expect(calls).toHaveLength(2);
  });
});

describe('github use case', () => {
  it('runs gh in the workspace folder', async () => {
    const seen: string[] = [];
    const useCases = makeGithubUseCases({
      repos: {
        workspaces: {
          findById: (id: string) =>
            Promise.resolve(id === 'w1' ? { id, path: '/home/x/proj' } : undefined),
        },
      },
      github: {
        items: (_repo: string, _numbers: readonly number[], cwd: string) => {
          seen.push(cwd);
          return Promise.resolve({
            ok: true as const,
            items: [],
            fetchedAt: '2026-01-01T00:00:00.000Z',
          });
        },
      },
    } as never);
    await useCases.items('w1' as never, 'a/b', [1]);
    expect(seen).toEqual(['/home/x/proj']);
    await expect(useCases.items('w2' as never, 'a/b', [1])).rejects.toThrow(/not found/);
  });
});
