import type { DiffFile } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { changeMarks } from './changeMarks.ts';

const file = (path: string, status: DiffFile['status'], untracked?: boolean): DiffFile => ({
  path,
  oldPath: null,
  status,
  additions: 1,
  deletions: 0,
  binary: false,
  ...(untracked && { untracked }),
});

describe('changeMarks', () => {
  it('marks changed files and every folder above them', () => {
    const marks = changeMarks([
      file('a/b/c.ts', 'M'),
      file('top.md', 'A'),
      file('a/new.ts', 'A', true),
    ]);
    expect([...marks.files]).toEqual([
      ['a/b/c.ts', 'M'],
      ['top.md', 'A'],
      ['a/new.ts', '?'],
    ]);
    expect([...marks.folders].sort()).toEqual(['a', 'a/b']);
  });

  it('leaves deleted files out of the tree', () => {
    const marks = changeMarks([file('gone/x.ts', 'D'), file('keep.ts', 'M')]);
    expect([...marks.files.keys()]).toEqual(['keep.ts']);
    expect(marks.folders.size).toBe(0);
  });
});
