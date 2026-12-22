import { describe, expect, it } from 'vitest';
import { chatState, chatStateLabel, taskState } from './statusState.ts';

describe('taskState', () => {
  it('folds the task statuses into asking, working, to do, idle and done', () => {
    expect(taskState('asks_you')).toBe('asks');
    expect(taskState('working')).toBe('working');
    expect(taskState('queued')).toBe('working');
    expect(taskState('todo')).toBe('todo');
    expect(taskState('done')).toBe('done');
    expect(taskState('dropped')).toBe('done');
    for (const status of ['review', 'stalled', 'waiting', 'reported'] as const) {
      expect(taskState(status)).toBe('idle');
    }
  });
});

describe('chatState', () => {
  it('is working while the agent runs or waits its turn, idle otherwise, done once closed', () => {
    expect(chatState({ status: 'running' })).toBe('working');
    expect(chatState({ status: 'queued' })).toBe('working');
    expect(chatState({ status: 'awaiting_permission', backgroundJobs: 1 })).toBe('asks');
    expect(chatState({ status: 'idle', backgroundJobs: 1, waitingPrompts: 1 })).toBe('asks');
    for (const status of ['idle', 'error'] as const) {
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
