import type { SubagentStep, Timestamp } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { formatElapsed, subagentStats, subagentTitle } from './subagent.ts';

const step = (over: Partial<SubagentStep> = {}): SubagentStep => ({
  agentType: 'Explore',
  description: 'Find the routes',
  model: null,
  status: 'done',
  startedAt: '2026-01-01T00:00:00.000Z' as Timestamp,
  endedAt: '2026-01-01T00:02:05.000Z' as Timestamp,
  toolCount: 5,
  tokens: null,
  ...over,
});

describe('subagent step line', () => {
  it('shows duration and tool count once done', () => {
    expect(subagentStats(step())).toBe('2m 5s · 5 tools');
    expect(subagentStats(step({ toolCount: 1, endedAt: null }))).toBe('1 tool');
  });

  it('shows nothing while running', () => {
    expect(subagentStats(step({ status: 'running', endedAt: null }))).toBe('');
  });

  it('formats elapsed times and falls back to a generic title', () => {
    expect(formatElapsed(4200)).toBe('4s');
    expect(formatElapsed(3_780_000)).toBe('1h 3m');
    expect(subagentTitle(step({ agentType: null }))).toBe('Agent');
  });
});
