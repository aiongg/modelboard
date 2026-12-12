import { describe, expect, it } from 'vitest';
import { overflowKeys } from './loadable.ts';

describe('overflowKeys', () => {
  it('drops the oldest keys beyond the limit, skipping those kept', () => {
    expect(overflowKeys(['a', 'b', 'c', 'd'], 2, () => false)).toEqual(['a', 'b']);
    expect(overflowKeys(['a', 'b', 'c', 'd'], 2, (k) => k === 'a')).toEqual(['b', 'c']);
    expect(overflowKeys(['a', 'b'], 2, () => false)).toEqual([]);
  });
});
