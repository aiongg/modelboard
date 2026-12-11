import { describe, expect, it } from 'vitest';
import { clipMatchLine, fileLanguage, fileMedia, normalizeFilePath, parentPath } from './files.ts';

describe('file paths', () => {
  it('normalizes typed paths to workspace form, refusing ones outside', () => {
    expect(normalizeFilePath('./src//app.ts', '/w')).toBe('src/app.ts');
    expect(normalizeFilePath('/w/src/', '/w/')).toBe('src');
    expect(normalizeFilePath('/w', '/w')).toBe('');
    expect(normalizeFilePath('/wx/a', '/w')).toBeNull();
    expect(normalizeFilePath('src/../../x', '/w')).toBeNull();
    expect(parentPath('a/b/c.ts')).toBe('a/b');
    expect(parentPath('c.ts')).toBe('');
  });

  it('picks a language by extension or name', () => {
    expect(fileLanguage('a/b.TSX')).toBe('tsx');
    expect(fileLanguage('Cargo.lock')).toBe('toml');
    expect(fileLanguage('x/Dockerfile')).toBe('dockerfile');
    expect(fileLanguage('.env')).toBeNull();
    expect(fileLanguage('notes')).toBeNull();
    expect(fileMedia('shot.PNG')).toEqual({ kind: 'image', type: 'image/png' });
  });
});

describe('clipMatchLine', () => {
  it('drops indentation and moves the ranges with the text', () => {
    expect(clipMatchLine('    const a = 1;', [[10, 11]])).toEqual({
      text: 'const a = 1;',
      ranges: [[6, 7]],
    });
  });

  it('cuts a long line to a window around its first match', () => {
    const line = `${'x'.repeat(100)}needle${'y'.repeat(100)}`;
    const clipped = clipMatchLine(line, [[100, 106]], 50);
    expect(clipped.text).toBe(`…${'x'.repeat(40)}needle${'y'.repeat(4)}…`);
    expect(clipped.ranges).toEqual([[41, 47]]);
    expect(clipped.text.slice(41, 47)).toBe('needle');
  });

  it('drops ranges outside the window', () => {
    const line = `needle${'x'.repeat(100)}needle`;
    expect(
      clipMatchLine(
        line,
        [
          [0, 6],
          [106, 112],
        ],
        20,
      ).ranges,
    ).toEqual([[0, 6]]);
  });
});
