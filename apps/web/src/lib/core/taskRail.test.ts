import {
  newAgentId,
  newBoardId,
  newItemId,
  newProjectId,
  newTaskId,
  NOT_A_CARD,
  type BoardItem,
  type Task,
  type TaskId,
  type Timestamp,
} from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  cardsWithWrites,
  earlierVersions,
  journalText,
  railCards,
  railNotes,
  subTaskRows,
  withCard,
} from './taskRail.ts';

const at = (minute: number) =>
  `2026-12-13T10:${String(minute).padStart(2, '0')}:00.000Z` as Timestamp;
const boardId = newBoardId();
const taskId = newTaskId();
const projectId = newProjectId();

const note = (text: string, minute: number): BoardItem => ({
  ...NOT_A_CARD,
  id: newItemId(),
  boardId,
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  z: 0,
  taskId,
  kind: 'note',
  data: { text, color: 'yellow' },
  createdAt: at(minute),
  updatedAt: at(minute),
});

const finding = (claim: string, minute: number, supersedesId: BoardItem['id'] | null = null) =>
  ({
    ...note('', minute),
    kind: 'finding',
    data: { claim, evidence: '', confidence: null },
    supersedesId,
  }) as BoardItem;

const task = (id: TaskId, parentId: TaskId | null, rank: number, byAgent = false): Task => ({
  id,
  projectId,
  number: rank,
  parentId,
  requesterId: null,
  rank,
  title: `T${String(rank)}`,
  state: '',
  lifecycle: 'open',
  startWhenReady: false,
  ownerReview: false,
  priority: null,
  starred: false,
  createdBy: byAgent ? newAgentId() : 'owner',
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
  createdAt: at(0),
  updatedAt: at(0),
});

describe('cardsWithWrites', () => {
  it('shows unsent note edits, new notes and deletions over the server cards', () => {
    const brief = note('Brief', 1);
    const gone = note('Old', 2);
    const added = newItemId();
    const shown = cardsWithWrites(
      [brief, gone],
      taskId,
      [
        { kind: 'updateItem', itemId: brief.id, patch: { data: { text: 'Brief, edited' } } },
        { kind: 'deleteItem', itemId: gone.id },
        {
          kind: 'createItem',
          itemId: added,
          boardId,
          input: { id: added, kind: 'note', taskId, data: { text: 'New' } },
        },
        { kind: 'createAgent' },
      ],
      at(5),
    );
    expect(shown.map((c) => (c.kind === 'note' ? c.data.text : c.kind))).toEqual([
      'Brief, edited',
      'New',
    ]);
  });
});

describe('withCard', () => {
  it('keeps cards oldest first and drops one moved to another task', () => {
    const a = note('a', 1);
    const b = note('b', 2);
    expect(withCard([b], taskId, a).map((c) => c.id)).toEqual([a.id, b.id]);
    expect(withCard([a, b], taskId, { ...a, taskId: newTaskId() })).toEqual([b]);
  });
});

describe('railCards', () => {
  it('lists the latest version of each card, newest first, with its version number', () => {
    const v1 = finding('first', 1);
    const v2 = finding('second', 3, v1.id);
    const other = finding('other', 2);
    const rows = railCards([note('brief', 0), v1, other, v2]);
    expect(rows.map((r) => [r.card.id, r.version])).toEqual([
      [v2.id, 2],
      [other.id, 1],
    ]);
    expect(earlierVersions([v1, other, v2], v2.id)).toEqual([v1]);
  });
});

describe('subTaskRows', () => {
  it('nests the owner’s sub-tasks and sets apart those agents made', () => {
    const child = task(newTaskId(), taskId, 1);
    const grandchild = task(newTaskId(), child.id, 1);
    const byAgent = task(newTaskId(), taskId, 2, true);
    const unrelated = task(newTaskId(), null, 3);
    const rows = subTaskRows(taskId, [byAgent, grandchild, child, unrelated, child]);
    expect(rows.mine.map((r) => [r.task.id, r.depth])).toEqual([
      [child.id, 0],
      [grandchild.id, 1],
    ]);
    expect(rows.byAgents.map((r) => r.task.id)).toEqual([byAgent.id]);
  });
});

describe('journalText', () => {
  it('names what happened, with the detail its payload carries', () => {
    expect(journalText({ type: 'created', payload: { title: 'X' } })).toBe('created the task');
    expect(journalText({ type: 'lifecycle_changed', payload: { from: 'open', to: 'done' } })).toBe(
      'changed the lifecycle: done',
    );
  });
});

describe('railNotes', () => {
  it('lists the brief, then Brief, Plan and Open questions, then other notes oldest first', () => {
    const brief = note('Do the thing', 1);
    const report = note('# Report\nlong text', 2);
    const questions = note('# Open questions\n- one', 3);
    const plan = note('## Plan\n- [ ] step', 4);
    const later = note('Another note', 5);
    const order = railNotes([brief, report, questions, plan, later]).map((n) => n.id);
    expect(order).toEqual([brief.id, plan.id, questions.id, report.id, later.id]);
  });
});
