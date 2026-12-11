import { z } from 'zod';
import { AbsolutePath, PATH_MAX } from './workspace.ts';

export const DirEntry = z.object({
  name: z.string().min(1),
  path: AbsolutePath,
  isGitRepo: z.boolean(),
});
export type DirEntry = z.infer<typeof DirEntry>;

/** A single directory name: no separators, not `.` or `..`. */
export const DirName = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((name) => !name.includes('/') && !name.includes('\0') && name !== '.' && name !== '..', {
    error: 'Not a valid folder name',
  });

// Files inside a workspace folder, for file windows.

/**
 * A path relative to a workspace folder, in canonical form: `''` for the folder itself, else
 * segments joined by `/` with no leading or trailing slash and no `.` or `..`.
 */
export const WorkspaceFilePath = z
  .string()
  .max(PATH_MAX)
  .refine(
    (path) =>
      path === '' ||
      (!path.includes('\0') && path.split('/').every((s) => s !== '' && s !== '.' && s !== '..')),
    { error: 'Not a path inside the workspace folder' },
  );

export const FILE_ENTRY_KINDS = ['dir', 'file'] as const;
export const FileEntryKind = z.enum(FILE_ENTRY_KINDS);
export type FileEntryKind = z.infer<typeof FileEntryKind>;

export const FileEntry = z.object({
  name: z.string().min(1),
  kind: FileEntryKind,
  /** Bytes, for files. */
  size: z.number().int().nonnegative().optional(),
});
export type FileEntry = z.infer<typeof FileEntry>;

export const FileStat = z.object({
  kind: FileEntryKind,
  size: z.number().int().nonnegative(),
  /** Last modification, in epoch milliseconds. */
  mtime: z.number(),
});
export type FileStat = z.infer<typeof FileStat>;

export const FILE_CONTENT_KINDS = ['text', 'image', 'pdf', 'binary'] as const;
export const FileContentKind = z.enum(FILE_CONTENT_KINDS);
export type FileContentKind = z.infer<typeof FileContentKind>;

/** Text files larger than this are cut at the last whole line before it. */
export const FILE_TEXT_MAX_BYTES = 2 * 1024 * 1024;

export const FileContent = z.object({
  kind: FileContentKind,
  size: z.number().int().nonnegative(),
  mtime: z.number(),
  /** Text files: the language for highlighting, when known. */
  language: z.string().optional(),
  /** Text files: the content, cut at `FILE_TEXT_MAX_BYTES`. */
  text: z.string().optional(),
  /** The text holds only the start of the file. */
  truncated: z.boolean().optional(),
});
export type FileContent = z.infer<typeof FileContent>;
