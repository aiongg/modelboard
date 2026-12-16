import { describe, expect, it } from 'vitest';
import type { BoardItem } from '@modelboard/shared';
import { isImagePath, thumbnailUrl } from './thumbnails.ts';

const source = { rawUrl: (path: string) => `/raw/${path}` };
const item = (kind: string, data: object) => ({ kind, data }) as unknown as BoardItem;

describe('isImagePath', () => {
  it('matches picture extensions in any case', () => {
    for (const path of ['a.png', 'x/b.JPG', 'c.jpeg', 'd.gif', 'e.webp', 'f.AVIF']) {
      expect(isImagePath(path)).toBe(true);
    }
  });

  it('rejects other files, folders and bare dot names', () => {
    for (const path of ['a.ts', 'doc.pdf', 'png', '.png', 'dir/', '', 'a.png.txt']) {
      expect(isImagePath(path)).toBe(false);
    }
  });
});

describe('thumbnailUrl', () => {
  it('shows image resources and image files, and leaves the rest as chips', () => {
    expect(thumbnailUrl(item('image', { path: 'out/a.png' }), source)).toBe('/raw/out/a.png');
    expect(thumbnailUrl(item('file', { path: 'shot.webp' }), source)).toBe('/raw/shot.webp');
    expect(thumbnailUrl(item('file', { path: 'src/a.ts' }), source)).toBeUndefined();
    expect(thumbnailUrl(item('note', { text: 'x.png' }), source)).toBeUndefined();
    expect(thumbnailUrl(undefined, source)).toBeUndefined();
  });

  it('prefers the local file while an upload runs', () => {
    const file = item('file', { path: '.modelboard/uploads/u1/p.png' });
    expect(thumbnailUrl(file, { ...source, local: 'blob:1' })).toBe('blob:1');
  });
});
