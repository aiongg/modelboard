import { describe, expect, it } from 'vitest';
import { appliedRun, runView } from './runChoice.ts';

describe('run choice', () => {
  const agent = { model: 'opus', effort: 'high' } as const;

  it('shows a pending choice with a reset to what the next turn would run on', () => {
    const applied = appliedRun(agent, []);
    expect(runView(applied, { model: 'sonnet', effort: 'high' })).toEqual({
      shown: { model: 'sonnet', effort: 'high' },
      resetTo: agent,
    });
    expect(runView(applied, undefined)).toEqual({ shown: agent, resetTo: null });
  });

  it('counts the change an unsent message carries as applied: no reset', () => {
    const sent = { model: 'sonnet', effort: 'low' } as const;
    const applied = appliedRun(agent, [{}, { run: sent }, {}]);
    expect(applied).toEqual(sent);
    expect(runView(applied, sent)).toEqual({ shown: sent, resetTo: null });
  });
});
