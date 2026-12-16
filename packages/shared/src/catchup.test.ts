import { describe, expect, it } from 'vitest';
import { catchupHead } from './catchup.ts';

describe('catchupHead', () => {
  it('is the first non-empty line without Markdown markers', () => {
    expect(catchupHead('\n## Decide: keep the old API?\n\nmore')).toBe('Decide: keep the old API?');
    expect(catchupHead('- **Blocked**: waiting on CI\n- other')).toBe('Blocked waiting on CI');
    expect(catchupHead('1. Landed on main')).toBe('Landed on main');
    expect(catchupHead('  \n')).toBe('');
  });
});
