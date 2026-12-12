import { GITHUB_BODY_MAX } from '@modelboard/shared';
import type { GithubItemInfo, GithubReviewDecision } from '@modelboard/shared';
import { z } from 'zod';

const alias = (n: number): string => `i${String(n)}`;

const COMMON = `number title url body updatedAt author { login } labels(first: 20) { nodes { name color } } comments { totalCount }`;

/** One query for all numbers: `issueOrPullRequest` per number, sharing one fragment. */
export const buildQuery = (numbers: readonly number[]): string => `
query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
${numbers.map((n) => `    ${alias(n)}: issueOrPullRequest(number: ${String(n)}) { ...Item }`).join('\n')}
  }
}
fragment Item on IssueOrPullRequest {
  __typename
  ... on Issue {
    ${COMMON}
    state
    stateReason
    assignees(first: 10) { nodes { login } }
    closedByPullRequestsReferences(first: 5) { nodes { number url state merged } }
  }
  ... on PullRequest {
    ${COMMON}
    state
    isDraft
    reviewDecision
    headRefName
    headRefOid
    additions
    deletions
    changedFiles
    mergeable
    commits(last: 1) {
      nodes {
        commit {
          statusCheckRollup {
            state
            contexts(first: 100) {
              nodes {
                __typename
                ... on CheckRun { name conclusion status }
                ... on StatusContext { context state }
              }
            }
          }
        }
      }
    }
  }
}`;

const Nodes = <T extends z.ZodType>(item: T) => z.object({ nodes: z.array(item.nullable()) });

const Common = {
  number: z.number(),
  title: z.string(),
  url: z.string(),
  body: z.string(),
  updatedAt: z.iso.datetime(),
  author: z.object({ login: z.string() }).nullable(),
  labels: Nodes(z.object({ name: z.string(), color: z.string() })),
  comments: z.object({ totalCount: z.number() }),
};

const Issue = z.object({
  __typename: z.literal('Issue'),
  ...Common,
  state: z.string(),
  stateReason: z.string().nullable(),
  assignees: Nodes(z.object({ login: z.string() })),
  closedByPullRequestsReferences: Nodes(
    z.object({ number: z.number(), url: z.string(), state: z.string(), merged: z.boolean() }),
  ).nullable(),
});

const Context = z.union([
  z.object({
    __typename: z.literal('CheckRun'),
    name: z.string(),
    conclusion: z.string().nullable(),
    status: z.string(),
  }),
  z.object({ __typename: z.literal('StatusContext'), context: z.string(), state: z.string() }),
  z.object({ __typename: z.string() }),
]);

const PullRequest = z.object({
  __typename: z.literal('PullRequest'),
  ...Common,
  state: z.string(),
  isDraft: z.boolean(),
  reviewDecision: z.string().nullable(),
  headRefName: z.string(),
  headRefOid: z.string(),
  additions: z.number(),
  deletions: z.number(),
  changedFiles: z.number(),
  mergeable: z.string(),
  commits: Nodes(
    z.object({
      commit: z.object({
        statusCheckRollup: z.object({ state: z.string(), contexts: Nodes(Context) }).nullable(),
      }),
    }),
  ),
});

const Item = z.discriminatedUnion('__typename', [Issue, PullRequest]);

export const GraphqlResponse = z.object({
  data: z
    .object({ repository: z.record(z.string(), z.unknown()).nullable() })
    .nullable()
    .optional(),
  errors: z.array(z.object({ message: z.string() }).loose()).optional(),
});

const FAILED_CONCLUSIONS = new Set([
  'FAILURE',
  'TIMED_OUT',
  'CANCELLED',
  'STARTUP_FAILURE',
  'ACTION_REQUIRED',
]);

const present = <T>(values: readonly (T | null)[]): T[] => values.filter((v) => v !== null);

const stateOf = (state: string): 'open' | 'closed' | 'merged' =>
  state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : 'open';

const REVIEW: Readonly<Record<string, GithubReviewDecision | undefined>> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes_requested',
  REVIEW_REQUIRED: 'review_required',
};

const MERGEABLE: Readonly<Record<string, 'mergeable' | 'conflicting' | undefined>> = {
  MERGEABLE: 'mergeable',
  CONFLICTING: 'conflicting',
};

const ciOf = (
  pr: z.output<typeof PullRequest>,
): { state: 'passing' | 'failing' | 'pending' | 'none'; failing: string[] } => {
  const rollup = pr.commits.nodes[0]?.commit.statusCheckRollup;
  if (!rollup) return { state: 'none', failing: [] };
  const failing: string[] = [];
  for (const c of present(rollup.contexts.nodes)) {
    if ('conclusion' in c && c.conclusion !== null && FAILED_CONCLUSIONS.has(c.conclusion)) {
      failing.push(c.name);
    } else if ('context' in c && (c.state === 'FAILURE' || c.state === 'ERROR')) {
      failing.push(c.context);
    }
  }
  const state =
    rollup.state === 'SUCCESS'
      ? 'passing'
      : rollup.state === 'FAILURE' || rollup.state === 'ERROR'
        ? 'failing'
        : 'pending';
  return { state, failing };
};

const mapItem = (raw: z.output<typeof Item>): GithubItemInfo => {
  const base = {
    number: raw.number,
    title: raw.title,
    url: raw.url,
    state: stateOf(raw.state),
    author: raw.author?.login ?? null,
    labels: present(raw.labels.nodes),
    body: raw.body.slice(0, GITHUB_BODY_MAX),
    commentCount: raw.comments.totalCount,
    updatedAt: raw.updatedAt,
  };
  if (raw.__typename === 'PullRequest') {
    return {
      ...base,
      type: 'pull_request',
      isDraft: raw.isDraft,
      headRefName: raw.headRefName,
      headSha: raw.headRefOid,
      additions: raw.additions,
      deletions: raw.deletions,
      changedFiles: raw.changedFiles,
      reviewDecision: REVIEW[raw.reviewDecision ?? ''] ?? 'none',
      mergeable: MERGEABLE[raw.mergeable] ?? 'unknown',
      ci: ciOf(raw),
    };
  }
  return {
    ...base,
    type: 'issue',
    stateReason: raw.stateReason,
    assignees: present(raw.assignees.nodes).map((a) => a.login),
    closingPullRequests: present(raw.closedByPullRequestsReferences?.nodes ?? []).map((p) => ({
      number: p.number,
      url: p.url,
      state: p.merged ? 'merged' : stateOf(p.state),
    })),
  };
};

/** Thrown when the response says the repository is not there; the message is shown to the user. */
export class GithubQueryError extends Error {}

/**
 * Maps a GraphQL response to items, in the order of `numbers`. A number the repository does not
 * have becomes `missing`; a missing repository or an unreadable response throws.
 */
export const mapGraphqlResponse = (json: unknown, numbers: readonly number[]): GithubItemInfo[] => {
  const response = GraphqlResponse.parse(json);
  const repository = response.data?.repository;
  if (!repository) {
    throw new GithubQueryError(response.errors?.[0]?.message ?? 'GitHub returned no repository');
  }
  return numbers.map((n) => {
    const raw = repository[alias(n)];
    if (raw === null || raw === undefined) return { type: 'missing', number: n };
    return mapItem(Item.parse(raw));
  });
};
