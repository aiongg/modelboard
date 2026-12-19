import {
  newAgentId,
  newProjectId,
  newTaskId,
  type BoardSlotRef,
  type FeedAgent,
  type Timestamp,
} from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  agentsWithWrites,
  mergeFeedAgent,
  withSlotWrites,
  withTaskWrites,
  type TaskWrite,
} from './taskWrites.ts';

const at = '2026-12-13T10:00:00.000Z' as Timestamp;
const projectId = newProjectId();

describe('withTaskWrites', () => {
  it('shows a created task at once, then the owner’s edits and close over it', () => {
    const id = newTaskId();
    const writes: TaskWrite[] = [
      { kind: 'create', projectId, input: { id, title: 'Draft' }, at },
      { kind: 'update', taskId: id, patch: { title: 'Renamed', starred: true } },
      { kind: 'close', taskId: id, input: { outcome: 'done', summary: 'ok', evidence: [] }, at },
    ];
    expect(withTaskWrites(undefined, id, writes)).toMatchObject({
      number: 0,
      path: null,
      title: 'Renamed',
      starred: true,
      lifecycle: 'done',
      closedBy: 'owner',
      closeSummary: 'ok',
    });
  });

  it('leaves other tasks alone and keeps a later seen time', () => {
    const id = newTaskId();
    const task = withTaskWrites(undefined, id, [
      { kind: 'create', projectId, input: { id, title: 'T' }, at },
    ]);
    if (!task) throw new Error('no draft');
    const later = '2026-12-14T00:00:00.000Z' as Timestamp;
    expect(
      withTaskWrites({ ...task, seenAt: later }, id, [
        { kind: 'seen', taskId: id, at },
        { kind: 'update', taskId: newTaskId(), patch: { title: 'Other' } },
      ]),
    ).toMatchObject({ seenAt: later, title: 'T' });
  });
});

describe('withSlotWrites', () => {
  it('applies places and removes in order, shifting like a launcher', () => {
    const a: BoardSlotRef = { kind: 'task', id: newTaskId() };
    const b: BoardSlotRef = { kind: 'chat', id: newAgentId() };
    const slots = withSlotWrites(
      [{ index: 0, ref: a, pinnedAt: null }],
      [
        { kind: 'place', ref: b, index: 0 },
        { kind: 'remove', ref: a },
      ],
    );
    expect(slots).toEqual([{ index: 0, ref: b, pinnedAt: null }]);
  });

  it('turns a chat’s tile into its task’s when the chat is adopted', () => {
    const agentId = newAgentId();
    const taskId = newTaskId();
    const slots = withSlotWrites(
      [{ index: 2, ref: { kind: 'chat', id: agentId }, pinnedAt: null }],
      [{ kind: 'adopt', taskId, agentId }],
    );
    expect(slots).toEqual([{ index: 2, ref: { kind: 'task', id: taskId }, pinnedAt: null }]);
  });

  it('takes a chat off the board and out of the agents while its close is on the way', () => {
    const agentId = newAgentId();
    const other = newAgentId();
    const write: TaskWrite = { kind: 'closeChat', agentId, at };
    const slots = withSlotWrites(
      [
        { index: 0, ref: { kind: 'chat', id: agentId }, pinnedAt: null },
        { index: 1, ref: { kind: 'chat', id: other }, pinnedAt: null },
      ],
      [write],
    );
    expect(slots).toEqual([{ index: 1, ref: { kind: 'chat', id: other }, pinnedAt: null }]);
    const agents = new Map([
      [agentId, { id: agentId, taskId: null }],
      [other, { id: other, taskId: null }],
    ]);
    expect([...agentsWithWrites(agents, [write]).keys()]).toEqual([other]);
  });
});

describe('agentsWithWrites', () => {
  it("shows a closed chat back on its slot while the close's Undo is on the way", () => {
    const agentId = newAgentId();
    const writes: TaskWrite[] = [
      { kind: 'closeChat', agentId, at },
      { kind: 'reopenChat', agentId, slot: 3 },
    ];
    const agents = new Map([[agentId, { id: agentId, taskId: null }]]);
    expect([...agentsWithWrites(agents, writes).keys()]).toEqual([agentId]);
    const slot = { index: 3, ref: { kind: 'chat', id: agentId }, pinnedAt: null } as const;
    expect(withSlotWrites([slot], writes)).toMatchObject([{ index: 3, ref: slot.ref }]);
  });

  it('shows a chat of a task as closed, not gone, while its close is on the way', () => {
    const agentId = newAgentId();
    const agents = new Map([[agentId, { id: agentId, taskId: newTaskId(), closedAt: null }]]);
    const shown = agentsWithWrites(agents, [{ kind: 'closeChat', agentId, at }]);
    expect(shown.get(agentId)?.closedAt).toBe(at);
  });
});

describe('mergeFeedAgent', () => {
  const agent = (taskId: FeedAgent['taskId'], role: string | null) =>
    ({ taskId, role, status: 'idle' }) as Pick<FeedAgent, 'taskId' | 'role' | 'status'>;

  it('keeps a known task and role when an older worker sends none', () => {
    const taskId = newTaskId();
    expect(
      mergeFeedAgent(agent(taskId, 'implementer'), { ...agent(null, null), status: 'running' }),
    ).toEqual({
      taskId,
      role: 'implementer',
      status: 'running',
    });
  });

  it('takes the incoming values when they are set or nothing was known', () => {
    const taskId = newTaskId();
    expect(mergeFeedAgent(undefined, agent(null, null))).toEqual(agent(null, null));
    expect(mergeFeedAgent(agent(newTaskId(), null), agent(taskId, 'reviewer'))).toMatchObject({
      taskId,
      role: 'reviewer',
    });
  });
});
