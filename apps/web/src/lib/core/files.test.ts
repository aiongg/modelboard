import { describe, expect, it } from 'vitest';
import { firstLines, formatBytes, pathCrumbs } from './files.ts';

describe('file viewer helpers', () => {
  it('splits a path into crumbs that open each folder', () => {
    expect(pathCrumbs('', 'proj')).toEqual([{ name: 'proj', path: '' }]);
    expect(pathCrumbs('src/lib/a.ts', 'proj').map((c) => c.path)).toEqual([
      '',
      'src',
      'src/lib',
      'src/lib/a.ts',
    ]);
  });

  it('cuts previews and formats sizes', () => {
    expect(firstLines('a\nb\nc', 2)).toBe('a\nb');
    expect(firstLines('a\nb', 5)).toBe('a\nb');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(3_500)).toBe('3.4 KB');
    expect(formatBytes(12 * 1024 * 1024)).toBe('12 MB');
  });
});
