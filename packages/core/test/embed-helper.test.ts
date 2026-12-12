import { describe, expect, it } from 'vitest';
import { rrf } from '../src/infrastructure/history/embed-helper.ts';

describe('rrf', () => {
  it('fuses rankings by reciprocal rank, keeping first-seen order on ties', () => {
    const fused = rrf([1, 2, 3], [3, 4]);
    // 3: 1/63 + 1/61, 1: 1/61, 4: 1/62, 2: 1/62
    expect(fused.map(([id]) => id)).toEqual([3, 1, 2, 4]);
    expect(fused[0]?.[1]).toBeCloseTo(1 / 63 + 1 / 61, 12);
    expect(fused[1]?.[1]).toBeCloseTo(1 / 61, 12);
  });

  it('scores a chunk present in one list only', () => {
    expect(rrf([], [7])).toEqual([[7, 1 / 61]]);
  });
});
