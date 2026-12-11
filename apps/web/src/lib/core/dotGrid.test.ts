import { GRID_SIZE } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { dotGrid } from './dotGrid.ts';

describe('dotGrid', () => {
  it('only draws dots on world multiples of the grid size', () => {
    for (const zoom of [0.1, 0.3, 0.5, 0.75, 1, 1.5, 2, 4]) {
      const grid = dotGrid({ x: 0, y: 0, zoom });
      const worldSpacing = grid.fineSpacing / zoom;
      expect(worldSpacing % GRID_SIZE).toBeCloseTo(0);
      expect(grid.fineSpacing).toBeGreaterThanOrEqual(12);
    }
  });

  it('puts a dot on the world origin', () => {
    const grid = dotGrid({ x: 100, y: 37, zoom: 1 });
    // Tile centres sit at offset + spacing / 2; the origin (100, 37) is one of them.
    expect((100 - grid.fineOffset.x - grid.fineSpacing / 2) % grid.fineSpacing).toBeCloseTo(0);
    expect((37 - grid.fineOffset.y - grid.fineSpacing / 2) % grid.fineSpacing).toBeCloseTo(0);
  });
});
