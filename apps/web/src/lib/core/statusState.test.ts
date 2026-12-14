import { describe, expect, it } from 'vitest';
import { chatState, chatStateLabel, taskState } from './statusState.ts';

describe('taskState', () => {
  it('folds the task statuses into working, to do, idle and done', () => {
    expect(taskState('working')).toBe('working');
    expect(taskState('queued')).toBe('working');
    expect(taskState('todo')).toBe('todo');
    expect(taskState('done')).toBe('done');
    expect(taskState('dropped')).toBe('done');
    for (const status of ['asks_you', 'review', 'stalled', 'waiting', 'reported'] as const) {
      expect(taskState(status)).toBe('idle');
    }
  });
});

describe('chatState', () => {
  it('is working while the agent runs or waits its turn, idle otherwise, done once closed', () => {
    expect(chatState({ status: 'running' })).toBe('working');
    expect(chatState({ status: 'queued' })).toBe('working');
    for (const status of ['idle', 'awaiting_permission', 'error'] as const) {
      expect(chatState({ status })).toBe('idle');
    }
    expect(chatState({ status: 'running' }, true)).toBe('done');
  });

  it('is working between turns while background jobs run, and says so', () => {
    expect(chatState({ status: 'idle', backgroundJobs: 2 })).toBe('working');
    expect(chatStateLabel({ status: 'idle', backgroundJobs: 2 })).toBe(
      'Working: waiting for 2 background jobs',
    );
    expect(chatState({ status: 'idle', backgroundJobs: 0 })).toBe('idle');
  });
});
