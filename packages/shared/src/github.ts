import { z } from 'zod';

export const GITHUB_ITEMS_MAX = 30;
export const GITHUB_BODY_MAX = 2_000;

/** `owner/name`; also the only shape handed to the `gh` command. */
export const GithubRepo = z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, {
  error: 'Expected a repository as owner/name',
});
export type GithubRepo = z.infer<typeof GithubRepo>;

export const GithubNumbers = z
  .array(z.number().int().positive())
  .max(GITHUB_ITEMS_MAX, { error: `At most ${String(GITHUB_ITEMS_MAX)} issues and PRs` });

/** Data of a `github` board item. */
export const GithubData = z.object({ repo: GithubRepo, items: GithubNumbers });
export type GithubData = z.infer<typeof GithubData>;

/** `numbers` is a comma-separated list, as it travels in a query string. */
export const GithubItemsQuery = z.object({
  repo: GithubRepo,
  numbers: z
    .string()
    .transform((s) =>
      s === '' ? [] : s.split(',').map((n) => (/^\d+$/.test(n) ? Number(n) : NaN)),
    )
    .pipe(GithubNumbers),
});
export type GithubItemsQuery = z.infer<typeof GithubItemsQuery>;

export const GithubLabel = z.object({ name: z.string(), color: z.string() });

const ItemBase = {
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
  state: z.enum(['open', 'closed', 'merged']),
  author: z.string().nullable(),
  labels: z.array(GithubLabel),
  /** At most `GITHUB_BODY_MAX` characters. */
  body: z.string(),
  commentCount: z.number().int().nonnegative().default(0),
  /** Null from servers that predate the field. */
  updatedAt: z.iso.datetime().nullable().default(null),
};

export const GithubCiState = z.enum(['passing', 'failing', 'pending', 'none']);
export type GithubCiState = z.infer<typeof GithubCiState>;

export const GithubReviewDecision = z.enum([
  'approved',
  'changes_requested',
  'review_required',
  'none',
]);
export type GithubReviewDecision = z.infer<typeof GithubReviewDecision>;

export const GithubIssueInfo = z.object({
  ...ItemBase,
  type: z.literal('issue'),
  stateReason: z.string().nullable(),
  assignees: z.array(z.string()),
  /** Pull requests that close the issue when merged. */
  closingPullRequests: z.array(
    z.object({
      number: z.number().int(),
      url: z.string(),
      state: z.enum(['open', 'closed', 'merged']),
    }),
  ),
});

export const GithubPullRequestInfo = z.object({
  ...ItemBase,
  type: z.literal('pull_request'),
  isDraft: z.boolean(),
  headRefName: z.string(),
  /** Commit the branch points at; null from servers that predate the field. */
  headSha: z.string().nullable().default(null),
  additions: z.number().int().nonnegative().default(0),
  deletions: z.number().int().nonnegative().default(0),
  changedFiles: z.number().int().nonnegative().default(0),
  reviewDecision: GithubReviewDecision,
  mergeable: z.enum(['mergeable', 'conflicting', 'unknown']),
  ci: z.object({ state: GithubCiState, failing: z.array(z.string()) }),
});

/** A number that is neither an issue nor a PR in the repository. */
export const GithubMissingInfo = z.object({
  type: z.literal('missing'),
  number: z.number().int().positive(),
});

export const GithubItemInfo = z.discriminatedUnion('type', [
  GithubIssueInfo,
  GithubPullRequestInfo,
  GithubMissingInfo,
]);
export type GithubItemInfo = z.infer<typeof GithubItemInfo>;
export type GithubIssueInfo = z.infer<typeof GithubIssueInfo>;
export type GithubPullRequestInfo = z.infer<typeof GithubPullRequestInfo>;

/** Failures (no `gh`, not signed in, unknown repository) come back as a message to show. */
export const GithubItemsResponse = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), items: z.array(GithubItemInfo), fetchedAt: z.iso.datetime() }),
  z.object({ ok: z.literal(false), message: z.string() }),
]);
export type GithubItemsResponse = z.infer<typeof GithubItemsResponse>;

export const githubRepoUrl = (repo: string): string => `https://github.com/${repo}`;
