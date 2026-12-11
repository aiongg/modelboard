import { describe, expect, it } from 'vitest';
import { shortModelLabel } from './modelLabel.ts';

describe('shortModelLabel', () => {
  it('keeps the version and one letter of the effort', () => {
    expect(shortModelLabel('Fable 5.5 (1M context)', 'medium')).toBe('5.5 M');
    expect(shortModelLabel('Opus 4.7', 'xhigh')).toBe('4.7 X');
    expect(shortModelLabel('Opus 4.7', 'max')).toBe('4.7 Mx');
  });

  it('keeps a name without a version whole', () => {
    expect(shortModelLabel('Haiku', 'low')).toBe('Haiku L');
  });
});
