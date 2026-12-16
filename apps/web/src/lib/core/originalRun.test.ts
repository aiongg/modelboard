import type { AgentEntry } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { originalRun } from './originalRun.ts';

const notice = (config: object) =>
  ({ id: 'n', kind: 'notice', text: '', config }) as unknown as AgentEntry;

describe('originalRun', () => {
  const now = { model: 'opus', effort: 'high' } as const;

  it('takes the from of the first change of each field', () => {
    const entries = [
      notice({ model: { from: 'sonnet', to: 'fable' } }),
      notice({ model: { from: 'fable', to: 'opus' }, effort: { from: 'medium', to: 'high' } }),
    ];
    expect(originalRun(entries, now)).toEqual({ model: 'sonnet', effort: 'medium' });
  });

  it('keeps the current value of a field that never changed', () => {
    expect(originalRun([], now)).toEqual(now);
    expect(originalRun([notice({ effort: { from: 'low', to: 'high' } })], now)).toEqual({
      model: 'opus',
      effort: 'low',
    });
  });
});
