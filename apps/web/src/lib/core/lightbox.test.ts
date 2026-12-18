import { describe, expect, it } from 'vitest';
import { downloadLink, stepIndex } from './lightbox.ts';

describe('lightbox', () => {
  it('steps between pictures without wrapping', () => {
    expect(stepIndex(0, 3, 'next')).toBe(1);
    expect(stepIndex(2, 3, 'next')).toBeNull();
    expect(stepIndex(0, 3, 'previous')).toBeNull();
    expect(stepIndex(2, 3, 'previous')).toBe(1);
    expect(stepIndex(0, 1, 'next')).toBeNull();
    expect(stepIndex(0, 1, 'previous')).toBeNull();
  });

  it('downloads a project file as an attachment, and an upload under its name', () => {
    expect(downloadLink('/api/projects/p/files/raw?path=a%2Fb.png', 'b.png')).toEqual({
      href: '/api/projects/p/files/raw?path=a%2Fb.png&download=1',
      name: '',
    });
    expect(downloadLink('blob:http://x/123', 'shot.png')).toEqual({
      href: 'blob:http://x/123',
      name: 'shot.png',
    });
  });
});
