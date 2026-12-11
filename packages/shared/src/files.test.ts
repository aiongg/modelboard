import { describe, expect, it } from 'vitest';
import { fileLanguage, fileMedia, normalizeFilePath, parentPath } from './files.ts';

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
