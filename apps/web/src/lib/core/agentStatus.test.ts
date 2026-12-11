import { describe, expect, it } from 'vitest';
import { agentActivity, turnElapsed, type ActivityInput } from './agentStatus.ts';

const base: ActivityInput = {
  status: 'idle',
  lastActivityAt: '2026-12-11T10:00:00.000Z',
  seenAt: '2026-12-11T10:00:00.000Z',
  pendingPermission: false,
};

describe('agentActivity', () => {
  it('ranks waiting for the user above everything else', () => {
    expect(agentActivity({ ...base, status: 'awaiting_permission' })).toBe('waiting');
    // A request in the transcript counts even before the agent row catches up.
    expect(agentActivity({ ...base, status: 'running', pendingPermission: true })).toBe('waiting');
  });

  it('shows running and queued agents as working, and failed turns as errors', () => {
    expect(agentActivity({ ...base, status: 'running' })).toBe('working');
    expect(agentActivity({ ...base, status: 'queued' })).toBe('working');
    expect(agentActivity({ ...base, status: 'error', seenAt: null })).toBe('error');
  });

  it('marks an idle agent unread until its last finished turn was seen', () => {
    expect(agentActivity(base)).toBe('idle');
    expect(agentActivity({ ...base, seenAt: '2026-12-11T09:59:00.000Z' })).toBe('unread');
    expect(agentActivity({ ...base, seenAt: null })).toBe('unread');
    expect(agentActivity({ ...base, lastActivityAt: null, seenAt: null })).toBe('idle');
  });
});

describe('turnElapsed', () => {
  const start = '2026-12-11T10:00:00.000Z';
  const at = (seconds: number) => Date.parse(start) + seconds * 1000;

  it('formats seconds, minutes and hours', () => {
    expect(turnElapsed(start, at(42))).toBe('42s');
    expect(turnElapsed(start, at(185))).toBe('3m 05s');
    expect(turnElapsed(start, at(3720))).toBe('1h 02m');
    expect(turnElapsed(start, at(-5))).toBe('0s');
    expect(turnElapsed(null, at(1))).toBeNull();
  });
});
