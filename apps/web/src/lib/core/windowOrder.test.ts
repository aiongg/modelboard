import { describe, expect, it } from 'vitest';
import { stepWindow } from './windowOrder.ts';

const win = (id: string, x: number, y: number) => ({ id, x, y, width: 400, height: 300 });

describe('stepWindow', () => {
  // Two rows; the top-right window sits a little lower than its neighbour.
  const windows = [win('d', 450, 400), win('b', 450, 20), win('a', 0, 0), win('c', 0, 380)];

  it('steps in reading order and wraps around', () => {
    expect(stepWindow(windows, 'a', 1)?.id).toBe('b');
    expect(stepWindow(windows, 'b', 1)?.id).toBe('c');
    expect(stepWindow(windows, 'd', 1)?.id).toBe('a');
    expect(stepWindow(windows, 'a', -1)?.id).toBe('d');
  });

  it('starts at either end when no window is active', () => {
    expect(stepWindow(windows, null, 1)?.id).toBe('a');
    expect(stepWindow(windows, null, -1)?.id).toBe('d');
    expect(stepWindow([], null, 1)).toBeNull();
  });
});
