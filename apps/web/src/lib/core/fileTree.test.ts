import type { FileEntry } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { ancestorFolders, foldersShowing, treeRows } from './fileTree.ts';

describe('file tree', () => {
  it('lists the folders holding a path', () => {
    expect(ancestorFolders('')).toEqual(['']);
    expect(ancestorFolders('a.ts')).toEqual(['']);
    expect(ancestorFolders('src/lib/a.ts')).toEqual(['', 'src', 'src/lib']);
  });

  it('opens the folders holding a path, and the path itself when it is an open folder', () => {
    expect(foldersShowing('src/lib/a.ts', false)).toEqual(['', 'src', 'src/lib']);
    expect(foldersShowing('src/lib', true)).toEqual(['', 'src', 'src/lib']);
    expect(foldersShowing('', true)).toEqual(['']);
  });

  it('shows expanded folders depth first, loading until listed', () => {
    const dir = (name: string): FileEntry => ({ name, kind: 'dir' });
    const file = (name: string): FileEntry => ({ name, kind: 'file', size: 1 });
    const listings = new Map([
      ['', [dir('src'), dir('docs'), file('a.md')]],
      ['src', [file('b.ts')]],
    ]);
    const rows = treeRows(listings, new Set(['src', 'docs']));
    expect(rows.map((r) => [r.path, r.depth, r.expanded, r.loading])).toEqual([
      ['src', 0, true, false],
      ['src/b.ts', 1, false, false],
      ['docs', 0, true, true],
      ['a.md', 0, false, false],
    ]);
  });
});
