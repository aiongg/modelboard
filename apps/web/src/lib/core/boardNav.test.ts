import { describe, expect, it } from 'vitest';
import { boardDots, neighbourSlot, stripMove } from './boardNav.ts';

describe('board navigation', () => {
  it('maps the board as rows of four, the shown slot lit', () => {
    const rows = boardDots([0, 2, 5], 2);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.map((d) => (d.current ? 'x' : d.filled ? 'o' : '.')).join('')).toBe('o.x.');
    expect(rows[1]?.map((d) => (d.filled ? 'o' : '.')).join('')).toBe('.o..');
    expect(boardDots([], null)).toHaveLength(1);
  });

  it('moves along the board order sideways and to the nearest row up and down', () => {
    // Row 0: 0 . 2 .   Row 1: . . . .   Row 2: 8 . . 11
    const filled = [0, 2, 8, 11];
    expect(neighbourSlot(filled, 2, 'right')).toBe(8);
    expect(neighbourSlot(filled, 8, 'left')).toBe(2);
    expect(neighbourSlot(filled, 0, 'left')).toBeNull();
    expect(neighbourSlot(filled, 2, 'down')).toBe(11);
    expect(neighbourSlot(filled, 0, 'down')).toBe(8);
    expect(neighbourSlot(filled, 11, 'up')).toBe(2);
    expect(neighbourSlot(filled, 2, 'up')).toBeNull();
  });

  it('slides sideways within a row and vertically across rows', () => {
    expect(stripMove(0, 2)).toBe('next');
    expect(stripMove(2, 0)).toBe('previous');
    expect(stripMove(2, 8)).toBe('down');
    expect(stripMove(8, 3)).toBe('up');
  });
});
