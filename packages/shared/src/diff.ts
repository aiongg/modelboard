import { z } from 'zod';
import { FILE_LANGUAGES } from './files.ts';
import { WorkspaceFilePath } from './fs.ts';

const hasControlOrSpace = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
};

/**
 * A branch, tag or commit name as the user typed it. Names that start with `-` would read as
 * options, and spaces or control characters never occur in one.
 */
export const GitRef = z
  .string()
  .min(1)
  .max(200)
  .refine((ref) => !ref.startsWith('-') && !hasControlOrSpace(ref), {
    error: 'Not a valid branch or commit name',
  });
export type GitRef = z.infer<typeof GitRef>;

/**
 * Data of a `diff` board item. Both null: the working tree against `HEAD`. `head` set: that
 * branch or commit against `base` (default branch when null), as `base...head`. `base` alone
 * means `base...HEAD`. `path` null lists the changed files; set, it shows that file's diff.
 */
export const DiffData = z.object({
  base: GitRef.nullable().default(null),
  head: GitRef.nullable().default(null),
  path: WorkspaceFilePath.nullable().default(null),
});
export type DiffData = z.infer<typeof DiffData>;

export const DIFF_DEFAULT_DATA: DiffData = { base: null, head: null, path: null };

/** The two sides of a diff; both null is the working tree. */
export const diffIsWorkingTree = (data: Pick<DiffData, 'base' | 'head'>): boolean =>
  data.base === null && data.head === null;

/** `Working tree`, or `base...head` (`base` is the default branch's name when not set). */
export const diffLabel = (data: Pick<DiffData, 'base' | 'head'>, defaultBase?: string): string =>
  diffIsWorkingTree(data)
    ? 'Working tree'
    : `${data.base ?? defaultBase ?? 'default'}...${data.head ?? 'HEAD'}`;

/** Most changed files a listing holds. */
export const DIFF_FILES_MAX = 500;
/** Largest text, in bytes, of one side of a file's diff or of a patch. */
export const DIFF_TEXT_MAX_BYTES = 1024 * 1024;

export const DIFF_STATUSES = ['A', 'M', 'D', 'R'] as const;
export const DiffStatus = z.enum(DIFF_STATUSES);
export type DiffStatus = z.infer<typeof DiffStatus>;

export const DiffFile = z.object({
  path: z.string(),
  /** Where a renamed file came from. */
  oldPath: z.string().nullable(),
  status: DiffStatus,
  /** Null for binary files and when counting was skipped. */
  additions: z.number().int().nonnegative().nullable(),
  deletions: z.number().int().nonnegative().nullable(),
  binary: z.boolean(),
  /** Not known to git yet (listed as added); absent for files git tracks. */
  untracked: z.boolean().optional(),
});
export type DiffFile = z.infer<typeof DiffFile>;

export const GitFailure = z.object({
  ok: z.literal(false),
  /** `not_git`: the folder is no repository. `bad_ref`: a branch or commit does not exist. */
  reason: z.enum(['not_git', 'bad_ref', 'failed']),
  message: z.string(),
});
export type GitFailure = z.infer<typeof GitFailure>;

/** GET …/diff/files?base=&head= */
export const DiffQuery = z.object({ base: GitRef.optional(), head: GitRef.optional() });
export type DiffQuery = z.infer<typeof DiffQuery>;

export const DiffFileQuery = DiffQuery.extend({ path: WorkspaceFilePath });
export type DiffFileQuery = z.infer<typeof DiffFileQuery>;

export const DiffFilesResponse = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** The base as resolved: the default branch's name when none was given; null for the working tree. */
    base: z.string().nullable(),
    head: z.string().nullable(),
    /** Whether the new side is what the workspace folder holds, so a file window shows it. */
    openable: z.boolean(),
    files: z.array(DiffFile),
    truncated: z.boolean(),
  }),
  GitFailure,
]);
export type DiffFilesResponse = z.infer<typeof DiffFilesResponse>;

/** One side of a file: its text, or why there is none. */
export const DiffSide = z.object({
  /** Null when the file does not exist on this side. */
  text: z.string().nullable(),
  binary: z.boolean(),
  tooLarge: z.boolean(),
});
export type DiffSide = z.infer<typeof DiffSide>;

/** One file's diff: both sides in full, for a unified view of the changes. */
export const DiffFileContent = z.object({
  ok: z.literal(true),
  file: DiffFile,
  original: DiffSide,
  modified: DiffSide,
  language: z.enum(FILE_LANGUAGES).nullable(),
});
export type DiffFileContent = z.infer<typeof DiffFileContent>;

export const DiffFileResponse = z.discriminatedUnion('ok', [DiffFileContent, GitFailure]);
export type DiffFileResponse = z.infer<typeof DiffFileResponse>;

export const GitBranch = z.object({
  name: z.string(),
  /** ISO time of the branch's last commit. */
  committedAt: z.string(),
  current: z.boolean(),
});
export type GitBranch = z.infer<typeof GitBranch>;

/** GET …/diff/branches: local branches, most recently committed first. */
export const GitBranchesResponse = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), branches: z.array(GitBranch) }),
  GitFailure,
]);
export type GitBranchesResponse = z.infer<typeof GitBranchesResponse>;
