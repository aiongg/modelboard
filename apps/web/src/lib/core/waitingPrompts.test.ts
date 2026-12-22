import type { AgentId, Ask, FeedAgent, Task, TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { tasksWaitingBelow, waitingBelow } from './waitingPrompts.ts';

const task = (id: string, parentId: string | null, lifecycle = 'open') =>
  ({ id, parentId, lifecycle }) as unknown as Task;
const ask = (id: string, taskId: string, createdAt: string, over: Partial<Ask> = {}) =>
  ({
    id,
    taskId,
    sessionId: `s-${taskId}`,
    kind: 'approval',
    answer: null,
    createdAt,
    ...over,
  }) as unknown as Ask;

const tasks = [
  task('top', null),
  task('child', 'top'),
  task('deep', 'child'),
  task('idle', 'top'),
  task('closed', 'top', 'done'),
  task('other', null),
];
const open = new Map(tasks.filter((t) => t.lifecycle === 'open').map((t) => [t.id, t]));
const agents = new Map<AgentId, Pick<FeedAgent, 'taskId' | 'status'>>(
  tasks.map((t) => [
    `s-${t.id}` as AgentId,
    {
      taskId: t.id,
      status: t.id === 'idle' ? 'idle' : 'awaiting_permission',
    },
  ]),
);
const below = (id: string, asks: Ask[]) =>
  waitingBelow(id as TaskId, open, asks, (a) => agents.get(a)).map((p) => p.ask.id);

describe('waitingBelow', () => {
  const asks = [
    ask('late', 'child', '2026-01-03'),
    ask('early', 'deep', '2026-01-01'),
    ask('question', 'child', '2026-01-02', { kind: 'question' }),
    ask('stale', 'idle', '2026-01-01'),
    ask('of-closed', 'closed', '2026-01-01'),
    ask('elsewhere', 'other', '2026-01-01'),
    ask('own', 'top', '2026-01-01'),
    ask('answered', 'child', '2026-01-01', { answer: { optionId: 'allow', text: '' } }),
  ];

  it('lists what open sub-tasks wait on at any depth, oldest first', () => {
    expect(below('top', asks)).toEqual(['early', 'question', 'late']);
    expect(below('child', asks)).toEqual(['early']);
    expect(below('deep', asks)).toEqual([]);
  });
});

describe('tasksWaitingBelow', () => {
  it('marks every open task above a waiting session, not the session’s own', () => {
    const only = (id: string) => [agents.get(`s-${id}` as AgentId)].flatMap((a) => a ?? []);
    expect([...tasksWaitingBelow(open, only('deep'))]).toEqual(['child', 'top']);
    expect([...tasksWaitingBelow(open, only('closed'))]).toEqual([]);
    expect([...tasksWaitingBelow(open, only('idle'))]).toEqual([]);
  });
});
