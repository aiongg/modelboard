import { describe, expect, it } from 'vitest';
import { pickLine, selectedLines } from './fileSelection.ts';

describe('selectedLines', () => {
  it('covers the lines a selection touches', () => {
    expect(selectedLines(3, 5, 4)).toEqual({ from: 3, to: 5 });
    expect(selectedLines(3, 3, 2)).toEqual({ from: 3, to: 3 });
  });

  it('leaves out a line the selection only reaches the start of', () => {
    expect(selectedLines(3, 6, 0)).toEqual({ from: 3, to: 5 });
  });
});

describe('pickLine', () => {
  it('picks, extends both ways, narrows and drops', () => {
    const one = pickLine(null, 10);
    expect(one).toEqual({ from: 10, to: 10 });
    const grown = pickLine(one, 14);
    expect(grown).toEqual({ from: 10, to: 14 });
    expect(pickLine(grown, 7)).toEqual({ from: 7, to: 14 });
    expect(pickLine(grown, 12)).toEqual({ from: 12, to: 12 });
    expect(pickLine(one, 10)).toBeNull();
  });
});
