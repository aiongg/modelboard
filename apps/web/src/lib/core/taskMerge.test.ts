import {
  newAgentId,
  newProjectId,
  newTaskId,
  type Task,
  type TaskId,
  type Timestamp,
} from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { rankMergeCandidates } from './taskMerge.ts';
import { agentsWithWrites, tasksWithWrites, type TaskWrite } from './taskWrites.ts';

const at = '2026-01-01T00:00:00.000Z' as Timestamp;
const projectId = newProjectId();

const task = (id: TaskId, parentId: TaskId | null, number: number): Task => ({
  id,
  projectId,
  number,
  path: String(number),
  parentId,
  requesterId: null,
  rank: number,
  title: `T${String(number)}`,
  state: '',
  lifecycle: 'open',
  startWhenReady: false,
  sessionModel: null,
  sessionEffort: null,
  ownerReview: false,
  priority: null,
  starred: false,
  createdBy: 'owner',
  aliases: [],
  labels: [],
  pluginData: {},
  closedBy: null,
  closedAt: null,
  closeSummary: null,
  closeEvidence: [],
  review: null,
  lastTurn: null,
  stall: null,
  seenAt: null,
  mergedInto: null,
  createdAt: at,
  updatedAt: at,
});

describe('a pending merge', () => {
  it('shows the source merged, the target in its place and its sub-tasks and sessions moved', () => {
    const [top, source, target, other] = [newTaskId(), newTaskId(), newTaskId(), newTaskId()];
    const tasks = new Map([
      [top, task(top, null, 1)],
      [source, task(source, top, 2)],
      [target, task(target, source, 3)],
      [other, task(other, source, 4)],
    ]);
    const write: TaskWrite = { kind: 'merge', taskId: source, into: target, at };
    const shown = tasksWithWrites(tasks, [write]);
    expect(shown.get(source)).toMatchObject({ lifecycle: 'dropped', mergedInto: target });
    expect(shown.get(target)).toMatchObject({ parentId: top, rank: 2 });
    expect(shown.get(other)?.parentId).toBe(target);
    // Once the server has it, the same write changes nothing more.
    const again = tasksWithWrites(shown, [write]);
    expect([...again.values()]).toEqual([...shown.values()]);

    const sessionId = newAgentId();
    const agents = agentsWithWrites(new Map([[sessionId, { id: sessionId, taskId: source }]]), [
      write,
    ]);
    expect(agents.get(sessionId)?.taskId).toBe(target);
  });
});

describe('merge targets', () => {
  const candidates = [
    { id: newTaskId(), key: 'MD-4', title: 'Merge tasks', aliases: [] },
    { id: newTaskId(), key: 'MD-40', title: 'Picker', aliases: [] },
    { id: newTaskId(), key: 'MD-41', title: 'Other', aliases: ['MD-39'] },
  ];

  it('puts an exact key first, then keys starting with the query, and finds earlier keys', () => {
    expect(rankMergeCandidates(candidates, 'md-40', 10).map((c) => c.key)).toEqual(['MD-40']);
    expect(rankMergeCandidates(candidates, 'MD-4', 10).map((c) => c.key)).toEqual([
      'MD-4',
      'MD-40',
      'MD-41',
    ]);
    expect(rankMergeCandidates(candidates, 'md-39', 10).map((c) => c.key)).toEqual(['MD-41']);
    expect(rankMergeCandidates(candidates, 'merge', 10).map((c) => c.key)).toEqual(['MD-4']);
    expect(rankMergeCandidates(candidates, '', 2)).toHaveLength(2);
  });
});
