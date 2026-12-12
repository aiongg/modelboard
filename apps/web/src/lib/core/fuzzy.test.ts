import { describe, expect, it } from 'vitest';
import { fuzzyMatch, rankPaths } from './fuzzy.ts';

const PATHS = [
  'apps/web/src/lib/core/fileRefs.ts',
  'apps/web/src/components/organisms/FileViewer.svelte',
  'apps/web/src/components/organisms/FileWindow.svelte',
  'apps/server/src/http/routes/files.ts',
  'packages/core/src/application/files.ts',
  'packages/core/test/files.test.ts',
  'README.md',
  'docs/filesystem-notes/overview.md',
  'src/foo/bar.ts',
];

const top = (query: string): string[] => rankPaths(query, PATHS, 3).map((m) => m.path);

describe('fuzzyMatch', () => {
  it('needs a subsequence, ignoring case', () => {
    expect(fuzzyMatch('xyz', 'src/foo.ts')).toBeNull();
    expect(fuzzyMatch('SRC', 'src/foo.ts')?.indices).toEqual([0, 1, 2]);
    expect(fuzzyMatch('sft', 'src/foo.ts')).not.toBeNull();
  });

  it('reports the matched characters', () => {
    expect(fuzzyMatch('fvw', 'a/FileViewer.svelte')?.indices).toEqual([2, 6, 9]);
  });
});

describe('rankPaths', () => {
  it('puts file-name matches first', () => {
    expect(top('files.ts')[0]).toBe('apps/server/src/http/routes/files.ts');
    expect(top('readme')[0]).toBe('README.md');
    expect(top('FileViewer')[0]).toBe('apps/web/src/components/organisms/FileViewer.svelte');
  });

  it('prefers matches at word starts and consecutive runs', () => {
    expect(top('fvw')[0]).toBe('apps/web/src/components/organisms/FileViewer.svelte');
    expect(top('foobar')[0]).toBe('src/foo/bar.ts');
  });

  it('prefers a name match over a folder match', () => {
    const ranked = rankPaths('files', PATHS, 10).map((m) => m.path);
    expect(ranked.indexOf('packages/core/src/application/files.ts')).toBeLessThan(
      ranked.indexOf('docs/filesystem-notes/overview.md'),
    );
  });

  it('lists the first paths for an empty query and caps the count', () => {
    expect(rankPaths('', PATHS, 2).map((m) => m.path)).toEqual(PATHS.slice(0, 2));
    expect(rankPaths('s', PATHS, 2)).toHaveLength(2);
  });
});
