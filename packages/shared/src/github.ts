import { z } from 'zod';
import { DiffFile, DiffFileContent } from './diff.ts';
import { WorkspaceFilePath } from './fs.ts';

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

export const GITHUB_TITLE_MAX = 80;
export const GITHUB_NOTE_MAX = 2_000;
export const GITHUB_ITEM_NOTE_MAX = 500;

export const GithubTitle = z.string().trim().min(1).max(GITHUB_TITLE_MAX);
/** Markdown shown under the window's header. */
export const GithubNote = z.string().max(GITHUB_NOTE_MAX);
/** Plain text per issue or PR number (digits, as a string); numbers not in `items` are kept. */
export const GithubItemNotes = z
  .record(
    z.string().regex(/^[1-9]\d{0,8}$/, { error: 'Expected an issue or PR number' }),
    z.string().max(GITHUB_ITEM_NOTE_MAX),
  )
  .refine((r) => Object.keys(r).length <= GITHUB_ITEMS_MAX, {
    error: `At most ${String(GITHUB_ITEMS_MAX)} item notes`,
  });

/** Data of a `github` board item. The last three are optional: older releases never write them. */
export const GithubData = z.object({
  repo: GithubRepo,
  items: GithubNumbers,
  /** The window's title; the repository when absent. */
  title: GithubTitle.optional(),
  note: GithubNote.optional(),
  itemNotes: GithubItemNotes.optional(),
});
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
  /** The branch the PR merges into; null from servers that predate the field. */
  baseRefName: z.string().nullable().default(null),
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

export const GITHUB_DETAIL_BODY_MAX = 20_000;
export const GITHUB_COMMENT_BODY_MAX = 2_000;
/** Comments and reviews a detail holds: the most recent ones. */
export const GITHUB_DETAIL_COMMENTS = 30;

export const GithubDetailQuery = z.object({
  repo: GithubRepo,
  number: z
    .string()
    .regex(/^[1-9]\d{0,8}$/, { error: 'Expected an issue or pull request number' })
    .transform(Number),
});
export type GithubDetailQuery = z.infer<typeof GithubDetailQuery>;

export const GithubComment = z.object({
  author: z.string().nullable(),
  createdAt: z.iso.datetime(),
  /** At most `GITHUB_COMMENT_BODY_MAX` characters. */
  body: z.string(),
});
export type GithubComment = z.infer<typeof GithubComment>;

/** States GitHub may add later read as `commented`. */
export const GithubReviewState = z
  .enum(['approved', 'changes_requested', 'commented', 'dismissed', 'pending'])
  .catch('commented');
export type GithubReviewState = z.infer<typeof GithubReviewState>;

export const GithubReview = z.object({
  author: z.string().nullable(),
  state: GithubReviewState,
  /** At most `GITHUB_COMMENT_BODY_MAX` characters. */
  body: z.string(),
  /** Null while the review is pending. */
  submittedAt: z.iso.datetime().nullable(),
});
export type GithubReview = z.infer<typeof GithubReview>;

export const GithubCheckState = z
  .enum(['passing', 'failing', 'pending', 'skipped'])
  .catch('pending');
export type GithubCheckState = z.infer<typeof GithubCheckState>;

/** A check run or a commit status on the PR's head commit. */
export const GithubCheck = z.object({
  name: z.string(),
  state: GithubCheckState,
  url: z.string().nullable().default(null),
});
export type GithubCheck = z.infer<typeof GithubCheck>;

/** What an expanded row loads on demand: the parts too heavy for the list. */
export const GithubDetail = z.object({
  number: z.number().int().positive(),
  type: z.enum(['issue', 'pull_request']),
  /** At most `GITHUB_DETAIL_BODY_MAX` characters. */
  body: z.string(),
  updatedAt: z.iso.datetime().nullable().default(null),
  /** All comments on GitHub; `comments` holds the last `GITHUB_DETAIL_COMMENTS`, oldest first. */
  commentCount: z.number().int().nonnegative().default(0),
  comments: z.array(GithubComment).default([]),
  /** Pull requests only; the last `GITHUB_DETAIL_COMMENTS`, oldest first. */
  reviews: z.array(GithubReview).default([]),
  /** Pull requests only. */
  checks: z.array(GithubCheck).default([]),
});
export type GithubDetail = z.infer<typeof GithubDetail>;

export const GithubDetailResponse = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), detail: GithubDetail, fetchedAt: z.iso.datetime() }),
  z.object({ ok: z.literal(false), message: z.string() }),
]);
export type GithubDetailResponse = z.infer<typeof GithubDetailResponse>;

export const githubRepoUrl = (repo: string): string => `https://github.com/${repo}`;

/**
 * A branch name as it travels to `git fetch` in a refspec: no leading `-` or `/`, no `..`, `:`,
 * spaces or other characters git refuses in branch names.
 */
export const GithubBranchName = z
  .string()
  .max(200)
  .regex(/^(?![-/])(?!.*\.\.)(?!.*\/\/)(?!.*[/.]$)[A-Za-z0-9._/-]+$/, {
    error: 'Not a valid branch name',
  });

/** GET …/github/diff: `base` is the PR's base branch, when the list knows it. */
export const GithubDiffQuery = GithubDetailQuery.extend({ base: GithubBranchName.optional() });
export type GithubDiffQuery = z.infer<typeof GithubDiffQuery>;

/** GET …/github/diff/file */
export const GithubDiffFileQuery = GithubDiffQuery.extend({
  path: WorkspaceFilePath.refine((p) => p !== '', { error: 'Expected a file path' }),
});
export type GithubDiffFileQuery = z.infer<typeof GithubDiffFileQuery>;

/** Largest diff of one file a PR's Files tab shows, in bytes of either side or of its patch. */
export const GITHUB_DIFF_FILE_MAX_BYTES = 200 * 1024;

/**
 * A PR's changed files. `git`: read from the workspace's clone, so each file's diff has both
 * sides in full. `gh`: from `gh pr diff`, so a file's sides hold only the lines its hunks show.
 */
export const GithubDiffResponse = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    source: z.enum(['git', 'gh']),
    files: z.array(DiffFile),
    truncated: z.boolean(),
  }),
  z.object({ ok: z.literal(false), message: z.string() }),
]);
export type GithubDiffResponse = z.infer<typeof GithubDiffResponse>;

export const GithubDiffFileResponse = z.discriminatedUnion('ok', [
  DiffFileContent,
  z.object({ ok: z.literal(false), message: z.string() }),
]);
export type GithubDiffFileResponse = z.infer<typeof GithubDiffFileResponse>;

/** A model's short account of one issue or PR, kept until the user asks for a new one. */
export const GithubSummary = z.object({
  text: z.string(),
  createdAt: z.iso.datetime(),
  /** The item changed on GitHub (updated, or a PR's head moved) since the summary was written. */
  stale: z.boolean(),
});
export type GithubSummary = z.infer<typeof GithubSummary>;

/**
 * POST …/github/summary: writes a summary when there is none or it is stale, or always with
 * `refresh`. Safe to retry: a fresh summary is returned as it is.
 */
export const GithubSummaryRequest = z.object({
  repo: GithubRepo,
  number: z.number().int().positive(),
  refresh: z.boolean().optional(),
});
export type GithubSummaryRequest = z.infer<typeof GithubSummaryRequest>;

export const GithubSummaryResponse = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), summary: GithubSummary }),
  z.object({ ok: z.literal(false), message: z.string() }),
]);
export type GithubSummaryResponse = z.infer<typeof GithubSummaryResponse>;

/** GET …/github/summaries: the stored summaries of a window's items; never writes one. */
export const GithubSummariesQuery = GithubItemsQuery;
export type GithubSummariesQuery = z.infer<typeof GithubSummariesQuery>;

/** Items without a stored summary are left out. */
export const GithubSummariesResponse = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    summaries: z.array(z.object({ number: z.number().int().positive(), summary: GithubSummary })),
  }),
  z.object({ ok: z.literal(false), message: z.string() }),
]);
export type GithubSummariesResponse = z.infer<typeof GithubSummariesResponse>;
