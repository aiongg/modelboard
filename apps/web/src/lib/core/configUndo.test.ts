import { describe, expect, it } from 'vitest';
import { undoTarget } from './configUndo.ts';

describe('undoTarget', () => {
  const sonnet = { model: 'sonnet', effort: 'medium' } as const;

  it('goes back to the model and effort before the change', () => {
    expect(undoTarget(sonnet, { model: 'opus', effort: 'high' }, null)).toEqual(sonnet);
  });

  it('offers nothing for a change to the same values', () => {
    expect(undoTarget(sonnet, { model: 'sonnet' }, null)).toBeNull();
  });

  it('keeps going back to before the first of several quick changes', () => {
    const opus = { model: 'opus', effort: 'medium' } as const;
    expect(undoTarget(opus, { effort: 'high' }, sonnet)).toEqual(sonnet);
    expect(undoTarget(opus, { model: 'sonnet' }, sonnet)).toBeNull();
  });
});
