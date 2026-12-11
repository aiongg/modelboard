import { describe, expect, it } from 'vitest';
import { shortModelLabel } from './modelLabel.ts';

describe('shortModelLabel', () => {
  it('keeps the name and version and one letter of the effort', () => {
    expect(shortModelLabel('Fable 5.5 (1M context)', 'medium')).toBe('Fable 5.5 M');
    expect(shortModelLabel('Opus 4.7', 'xhigh')).toBe('Opus 4.7 X');
    expect(shortModelLabel('Opus 4.7', 'max')).toBe('Opus 4.7 Mx');
  });

  it('keeps a name without a version', () => {
    expect(shortModelLabel('Haiku', 'low')).toBe('Haiku L');
  });
});
