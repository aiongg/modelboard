import { describe, expect, it } from 'vitest';
import { chatState, taskState } from './statusState.ts';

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
    expect(chatState('running')).toBe('working');
    expect(chatState('queued')).toBe('working');
    for (const status of ['idle', 'awaiting_permission', 'error'] as const) {
      expect(chatState(status)).toBe('idle');
    }
    expect(chatState('running', true)).toBe('done');
  });
});
