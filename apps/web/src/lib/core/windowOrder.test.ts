import { describe, expect, it } from 'vitest';
import { aloneInFront, stepWindow, topZ } from './windowOrder.ts';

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

describe('aloneInFront', () => {
  it('needs the window on top and no other at its z', () => {
    const stack = [
      { id: 'a', z: 1 },
      { id: 'b', z: 3 },
      { id: 'c', z: 3 },
    ];
    expect(topZ(stack)).toBe(3);
    expect(topZ([])).toBe(0);
    expect(aloneInFront(stack, 'a')).toBe(false);
    expect(aloneInFront(stack, 'b')).toBe(false);
    expect(aloneInFront(stack.slice(0, 2), 'b')).toBe(true);
  });
});
