import { GithubDetailResponse, GithubItemInfo, GithubItemsResponse } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { makeGithubUseCases } from '../src/application/github.ts';
import { NotFoundError } from '../src/domain/errors.ts';
import { CachedGithub } from '../src/infrastructure/cached-github.ts';
import { GhCliGithub } from '../src/infrastructure/gh-cli-github.ts';
import { mapGraphqlDetail, mapGraphqlResponse } from '../src/infrastructure/github-graphql.ts';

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
        baseRefName: 'main',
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
      baseRefName: 'main',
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

    const old = {
      ...items[1],
      headSha: undefined,
      baseRefName: undefined,
      additions: undefined,
      updatedAt: undefined,
    };
    expect(GithubItemInfo.parse(old)).toMatchObject({
      headSha: null,
      baseRefName: null,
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

describe('mapGraphqlDetail', () => {
  const author = (login: string) => ({ login });
  const pr = {
    data: {
      repository: {
        issueOrPullRequest: {
          __typename: 'PullRequest',
          number: 2,
          body: 'y'.repeat(25_000),
          updatedAt: '2026-03-05T00:00:00Z',
          comments: {
            totalCount: 40,
            nodes: [
              { author: author('ann'), createdAt: '2026-03-01T00:00:00Z', body: 'z'.repeat(3_000) },
              null,
              { author: null, createdAt: '2026-03-03T00:00:00Z', body: 'Bump' },
            ],
          },
          reviews: {
            nodes: [
              {
                author: author('bob'),
                state: 'CHANGES_REQUESTED',
                body: 'Please rename',
                submittedAt: '2026-03-02T00:00:00Z',
              },
              { author: author('cy'), state: 'SOMETHING_NEW', body: '', submittedAt: null },
            ],
          },
          commits: {
            nodes: [
              {
                commit: {
                  statusCheckRollup: {
                    contexts: {
                      nodes: [
                        {
                          __typename: 'CheckRun',
                          name: 'test',
                          status: 'COMPLETED',
                          conclusion: 'FAILURE',
                          detailsUrl: 'https://ci.example/1',
                        },
                        {
                          __typename: 'CheckRun',
                          name: 'lint',
                          status: 'IN_PROGRESS',
                          conclusion: null,
                          detailsUrl: null,
                        },
                        {
                          __typename: 'CheckRun',
                          name: 'docs',
                          status: 'COMPLETED',
                          conclusion: 'SKIPPED',
                          detailsUrl: null,
                        },
                        {
                          __typename: 'StatusContext',
                          context: 'deploy',
                          state: 'SUCCESS',
                          targetUrl: 'https://ci.example/2',
                        },
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      },
    },
  };

  it('maps a pull request with capped bodies, reviews and checks', () => {
    const detail = mapGraphqlDetail(pr, 2);
    expect(detail.type).toBe('pull_request');
    expect(detail.body).toHaveLength(20_000);
    expect(detail.commentCount).toBe(40);
    expect(detail.comments.map((c) => [c.author, c.body.length])).toEqual([
      ['ann', 2_000],
      [null, 4],
    ]);
    expect(detail.reviews).toEqual([
      {
        author: 'bob',
        state: 'changes_requested',
        body: 'Please rename',
        submittedAt: '2026-03-02T00:00:00Z',
      },
      { author: 'cy', state: 'commented', body: '', submittedAt: null },
    ]);
    expect(detail.checks).toEqual([
      { name: 'test', state: 'failing', url: 'https://ci.example/1' },
      { name: 'lint', state: 'pending', url: null },
      { name: 'docs', state: 'skipped', url: null },
      { name: 'deploy', state: 'passing', url: 'https://ci.example/2' },
    ]);
    expect(GithubDetailResponse.parse({ ok: true, detail, fetchedAt: detail.updatedAt })).toEqual({
      ok: true,
      detail,
      fetchedAt: detail.updatedAt,
    });
  });

  it('maps an issue without reviews or checks, and reports an unknown number', () => {
    const issue = {
      data: {
        repository: {
          issueOrPullRequest: {
            __typename: 'Issue',
            number: 1,
            body: 'Steps',
            updatedAt: '2026-03-04T05:06:07Z',
            comments: { totalCount: 0, nodes: [] },
          },
        },
      },
    };
    expect(mapGraphqlDetail(issue, 1)).toMatchObject({ type: 'issue', reviews: [], checks: [] });
    const unknown = {
      data: { repository: { issueOrPullRequest: null } },
      errors: [{ message: 'Could not resolve to an issue or pull request with the number of 9.' }],
    };
    expect(() => mapGraphqlDetail(unknown, 9)).toThrow(/number of 9/);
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
        detail: () => Promise.resolve({ ok: false, message: 'unused' }),
        pullRequestDiff: () => Promise.resolve({ ok: false, message: 'unused' }),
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
  it('runs gh in the project folder', async () => {
    const seen: string[] = [];
    const github = {
      items: (_repo: string, _numbers: readonly number[], cwd: string) => {
        seen.push(cwd);
        return Promise.resolve({
          ok: true as const,
          items: [],
          fetchedAt: '2026-01-01T00:00:00.000Z',
        });
      },
    };
    const useCases = makeGithubUseCases({
      io: (id: string) =>
        id === 'w1'
          ? Promise.resolve({ root: '/home/x/proj', github })
          : Promise.reject(new NotFoundError('project', id)),
    } as never);
    await useCases.items('w1' as never, 'a/b', [1]);
    expect(seen).toEqual(['/home/x/proj']);
    await expect(useCases.items('w2' as never, 'a/b', [1])).rejects.toThrow(/not found/);
  });
});
