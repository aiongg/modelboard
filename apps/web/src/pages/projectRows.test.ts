import { describe, expect, it } from 'vitest';
import { sortProjectRows } from './projectRows.ts';

describe('sortProjectRows', () => {
  it('orders projects by label, ignoring case, and folders by machine, then path', () => {
    const rows = sortProjectRows([
      { label: 'sushi-stt', folders: [] },
      {
        label: 'Modelboard',
        folders: [
          { path: '/b', machineName: 'mac' },
          { path: '/z', machineName: null },
          { path: '/a', machineName: 'mac' },
          { path: '/c', machineName: 'box' },
        ],
      },
      { label: 'aiong', folders: [] },
    ]);
    expect(rows.map((r) => r.label)).toEqual(['aiong', 'Modelboard', 'sushi-stt']);
    expect(rows[1]?.folders.map((f) => `${f.machineName ?? '-'}${f.path}`)).toEqual([
      '-/z',
      'box/c',
      'mac/a',
      'mac/b',
    ]);
  });
});
