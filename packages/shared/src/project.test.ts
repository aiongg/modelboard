import { describe, expect, it } from 'vitest';
import { deriveProjectKey, pickProjectColor } from './project.ts';

describe('deriveProjectKey', () => {
  it('takes the initials of a name of several words', () => {
    expect(deriveProjectKey('/home/u/sushi-stt', [])).toBe('SS');
    expect(deriveProjectKey('/home/u/colorNames', [])).toBe('CN');
    expect(deriveProjectKey('/home/u/a_b_c_d_e', [])).toBe('ABCD');
  });

  it('takes the first letter and next consonant of one word', () => {
    expect(deriveProjectKey('/home/u/learn/', [])).toBe('LR');
  });

  it('finds another key when the best is taken', () => {
    const key = deriveProjectKey('/home/u/sushi-stt', ['SS']);
    expect(key).not.toBe('SS');
    expect(key).toMatch(/^S[A-Z]{1,3}$/);
  });

  it('always finds a 2–4 letter key, even for a name without letters', () => {
    expect(deriveProjectKey('/home/u/2024', [])).toMatch(/^[A-Z]{2,4}$/);
    const taken = ['PA', 'PB', 'PC'];
    expect(taken).not.toContain(deriveProjectKey('/x/1', taken));
  });
});

describe('pickProjectColor', () => {
  it('picks the colour fewest projects have', () => {
    expect(pickProjectColor([])).toBe('red');
    expect(pickProjectColor(['red', 'orange'])).toBe('yellow');
  });
});
