import { z } from 'zod';
import { AbsolutePath } from './workspace.ts';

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
