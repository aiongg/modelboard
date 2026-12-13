import { describe, expect, it } from 'vitest';
import { swipeStep } from './swipe.ts';

describe('swipe step', () => {
  it('turns a quick sideways swipe into the next or previous item', () => {
    expect(swipeStep(-120, 10, 200)).toBe('next');
    expect(swipeStep(120, -10, 200)).toBe('previous');
  });

  it('ignores short, slow and mostly vertical movements', () => {
    expect(swipeStep(-30, 0, 100)).toBeNull();
    expect(swipeStep(-200, 0, 1500)).toBeNull();
    expect(swipeStep(-100, 80, 200)).toBeNull();
  });
});
