import { describe, expect, it } from 'vitest';
import { deleteBlock, sortProjectRows } from './projectRows.ts';

describe('sortProjectRows', () => {
  it('orders projects by label, ignoring case, and folders by machine, then path', () => {
    const rows = sortProjectRows([
      { label: 'web-app', folders: [] },
      {
        label: 'Modelboard',
        folders: [
          { path: '/b', machineName: 'mac' },
          { path: '/z', machineName: null },
          { path: '/a', machineName: 'mac' },
          { path: '/c', machineName: 'box' },
        ],
      },
      { label: 'alpha', folders: [] },
    ]);
    expect(rows.map((r) => r.label)).toEqual(['alpha', 'Modelboard', 'web-app']);
    expect(rows[1]?.folders.map((f) => `${f.machineName ?? '-'}${f.path}`)).toEqual([
      '-/z',
      'box/c',
      'mac/a',
      'mac/b',
    ]);
  });
});

describe('delete reason', () => {
  it('names what blocks deleting a project, or null when nothing does', () => {
    expect(deleteBlock(0, 0)).toBeNull();
    expect(deleteBlock(3, 0)).toBe('3 open tasks');
    expect(deleteBlock(1, 2)).toBe('1 open task, 2 running chats');
  });
});
