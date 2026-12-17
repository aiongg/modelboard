import { describe, expect, it } from 'vitest';
import { neighbourSlot, stripMove } from './boardNav.ts';

describe('board navigation', () => {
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
