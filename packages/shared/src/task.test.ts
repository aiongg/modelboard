import { describe, expect, it } from 'vitest';
import type { AgentStatus } from './agent.ts';
import type { TaskId } from './ids.ts';
import { dependencyCycle, deriveTaskStatus, isTaskUnread } from './task.ts';
import type { TaskStatusInput } from './task.ts';
import type { Timestamp } from './timestamps.ts';

const at = (minute: number) =>
  `2026-12-13T10:${String(minute).padStart(2, '0')}:00.000Z` as Timestamp;

const input = (over: Partial<TaskStatusInput> = {}): TaskStatusInput => ({
  task: { lifecycle: 'open', review: null, stall: null, lastTurn: null },
  sessions: [],
  openDependencies: 0,
  openChildren: 0,
  ...over,
});
const session = (status: AgentStatus, minute = 0, ran = true) => ({
  status,
  createdAt: at(minute),
  turnStartedAt: ran ? at(minute) : null,
});
const task = (over: Partial<TaskStatusInput['task']>) => ({ ...input().task, ...over });

describe('deriveTaskStatus', () => {
  it('is To do before any session ran', () => {
    expect(deriveTaskStatus(input())).toBe('todo');
    expect(deriveTaskStatus(input({ sessions: [session('idle', 0, false)] }))).toBe('todo');
  });

  it('follows the rules in order, first match wins', () => {
    const report = {
      kind: 'report' as const,
      at: at(1),
      waitsOnChildren: false,
      proseQuestion: false,
    };
    expect(deriveTaskStatus(input({ task: task({ lastTurn: report }) }))).toBe('reported');
    expect(deriveTaskStatus(input({ task: task({ lastTurn: report }), openDependencies: 1 }))).toBe(
      'waiting',
    );
    expect(
      deriveTaskStatus(
        input({ task: task({ lastTurn: { ...report, waitsOnChildren: true } }), openChildren: 2 }),
      ),
    ).toBe('waiting');
    expect(deriveTaskStatus(input({ sessions: [session('queued')], openDependencies: 1 }))).toBe(
      'queued',
    );
    expect(deriveTaskStatus(input({ sessions: [session('queued'), session('running', 1)] }))).toBe(
      'working',
    );
    const stall = { reason: 'no_report' as const, at: at(2), detail: null, resetsAt: null };
    expect(deriveTaskStatus(input({ task: task({ stall }), sessions: [session('idle')] }))).toBe(
      'stalled',
    );
    // A recorded stall is over once a session runs or waits for a slot again.
    expect(deriveTaskStatus(input({ task: task({ stall }), sessions: [session('running')] }))).toBe(
      'working',
    );
    expect(deriveTaskStatus(input({ task: task({ stall }), sessions: [session('queued')] }))).toBe(
      'queued',
    );
    // No output for a long time while working is a stall of its own.
    const quiet = { ...stall, reason: 'no_output' as const };
    expect(
      deriveTaskStatus(input({ task: task({ stall: quiet }), sessions: [session('running')] })),
    ).toBe('stalled');
    const review = {
      outcome: 'done' as const,
      summary: '',
      evidence: [],
      requestedBy: 'owner' as const,
      requestedAt: at(3),
    };
    expect(
      deriveTaskStatus(
        input({
          task: task({
            review,
            stall: { reason: 'error', at: at(2), detail: null, resetsAt: null },
          }),
        }),
      ),
    ).toBe('review');
    expect(
      deriveTaskStatus(
        input({ task: task({ review }), sessions: [session('awaiting_permission')] }),
      ),
    ).toBe('asks_you');
    expect(
      deriveTaskStatus(
        input({ task: task({ lifecycle: 'done' }), sessions: [session('awaiting_permission')] }),
      ),
    ).toBe('done');
  });

  it('counts a tool permission as asking the owner', () => {
    expect(deriveTaskStatus(input({ sessions: [session('awaiting_permission')] }))).toBe(
      'asks_you',
    );
    // A background sub-agent's prompt waits while the main thread is idle or on its turn.
    for (const status of ['idle', 'running'] as const) {
      expect(
        deriveTaskStatus(input({ sessions: [{ ...session(status), waitingPrompts: 1 }] })),
      ).toBe('asks_you');
    }
  });

  it('is Stalled when the latest session failed and nothing runs', () => {
    expect(deriveTaskStatus(input({ sessions: [session('idle', 0), session('error', 1)] }))).toBe(
      'stalled',
    );
    expect(deriveTaskStatus(input({ sessions: [session('error', 0), session('idle', 1)] }))).toBe(
      'reported',
    );
  });
});

describe('isTaskUnread', () => {
  it('is unread when the last turn ended after the owner looked', () => {
    const lastTurn = {
      kind: 'report' as const,
      at: at(5),
      waitsOnChildren: false,
      proseQuestion: false,
    };
    expect(isTaskUnread({ lastTurn, seenAt: null })).toBe(true);
    expect(isTaskUnread({ lastTurn, seenAt: at(4) })).toBe(true);
    expect(isTaskUnread({ lastTurn, seenAt: at(6) })).toBe(false);
    expect(isTaskUnread({ lastTurn: null, seenAt: null })).toBe(false);
  });
});

describe('dependencyCycle', () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}` as TaskId;
  // 1 → 2 → 3, 4 → 3
  const edges = [
    { taskId: id(1), dependsOnId: id(2) },
    { taskId: id(2), dependsOnId: id(3) },
    { taskId: id(4), dependsOnId: id(3) },
  ];
  const calls: number[] = [];
  const edgesOf = (ids: readonly TaskId[]) => {
    calls.push(ids.length);
    return Promise.resolve(edges.filter((e) => ids.includes(e.taskId)));
  };

  it('finds a loop through other tasks, and a task depending on itself', async () => {
    expect(await dependencyCycle(id(3), [id(1)], edgesOf)).toBe(true);
    expect(await dependencyCycle(id(1), [id(1)], edgesOf)).toBe(true);
  });

  it('allows shared dependencies that close no loop', async () => {
    expect(await dependencyCycle(id(4), [id(1), id(2)], edgesOf)).toBe(false);
    expect(await dependencyCycle(id(5), [id(4)], edgesOf)).toBe(false);
  });

  it('asks the store once per level', async () => {
    calls.length = 0;
    await dependencyCycle(id(5), [id(1), id(4)], edgesOf);
    expect(calls).toEqual([2, 2]);
  });
});
