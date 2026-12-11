import { describe, expect, it } from 'vitest';
import { CreateBoardItemInput, UpdateBoardItemPatch } from './board-item.ts';
import { snapToGrid } from './layout/grid.ts';
import { tildify, untildify, workspaceTabLabels } from './paths.ts';

describe('workspaceTabLabels', () => {
  it('uses the last segment, and more of the path only where tails collide', () => {
    const labels = workspaceTabLabels([
      '/home/me/aiongg/modelboard',
      '/home/me/old/modelboard',
      '/home/me/notes',
      '/srv/x/old/modelboard',
    ]);
    expect(Object.fromEntries(labels)).toEqual({
      '/home/me/aiongg/modelboard': 'aiongg/modelboard',
      '/home/me/old/modelboard': 'me/old/modelboard',
      '/home/me/notes': 'notes',
      '/srv/x/old/modelboard': 'x/old/modelboard',
    });
  });

  it('keeps a path that is a tail of another at its own name', () => {
    expect(Object.fromEntries(workspaceTabLabels(['/m', '/a/m', '/']))).toEqual({
      '/m': 'm',
      '/a/m': 'a/m',
      '/': '/',
    });
  });
});

describe('tildify', () => {
  it('abbreviates the home directory and nothing else', () => {
    expect(tildify('/home/me', '/home/me')).toBe('~');
    expect(tildify('/home/me/src/app', '/home/me/')).toBe('~/src/app');
    expect(tildify('/home/meadow', '/home/me')).toBe('/home/meadow');
    expect(untildify('~/src', '/home/me')).toBe('/home/me/src');
  });
});

describe('snapToGrid', () => {
  it('rounds to the 24-unit grid and keeps at least one cell', () => {
    expect(snapToGrid({ x: 13, y: -11, width: 5, height: 190 })).toEqual({
      x: 24,
      y: 0,
      width: 24,
      height: 192,
    });
  });
});

describe('board item schemas', () => {
  it('accepts note creates only and rejects empty or unknown-field patches', () => {
    const id = crypto.randomUUID();
    expect(CreateBoardItemInput.safeParse({ id, kind: 'note', x: 0, y: 0 }).success).toBe(true);
    expect(CreateBoardItemInput.safeParse({ id, kind: 'agent', x: 0, y: 0 }).success).toBe(false);
    expect(UpdateBoardItemPatch.safeParse({}).success).toBe(false);
    expect(UpdateBoardItemPatch.safeParse({ kind: 'note' }).success).toBe(false);
    expect(UpdateBoardItemPatch.safeParse({ data: { text: 'hi' } }).success).toBe(true);
  });
});
