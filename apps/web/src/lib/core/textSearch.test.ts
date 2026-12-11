import { describe, expect, it } from 'vitest';
import { findLineMatches, rangeRuns } from './textSearch.ts';

describe('findLineMatches', () => {
  const text = 'const a = 1;\r\n  // A.b(\nnone\na.a';

  it('finds the query as typed, ignoring case unless asked, on 1-based lines', () => {
    expect(findLineMatches(text, 'a', false, 10)).toEqual([
      { line: 1, text: 'const a = 1;', ranges: [[6, 7]] },
      { line: 2, text: '// A.b(', ranges: [[3, 4]] },
      {
        line: 4,
        text: 'a.a',
        ranges: [
          [0, 1],
          [2, 3],
        ],
      },
    ]);
    expect(findLineMatches(text, 'A.b(', true, 10).map((m) => m.line)).toEqual([2]);
    expect(findLineMatches(text, 'a', false, 1)).toHaveLength(1);
    expect(findLineMatches(text, '', false, 10)).toEqual([]);
  });

  it('cuts text into marked runs', () => {
    expect(rangeRuns('a.a', [[2, 3]])).toEqual([
      { text: 'a.', hit: false },
      { text: 'a', hit: true },
    ]);
  });
});
