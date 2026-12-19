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
  chatNote,
  noteItemCount,
  earlierVersions,
  railItems,
  splitSubTasks,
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
  path: String(rank),
  parentId,
  requesterId: null,
  rank,
  title: `T${String(rank)}`,
  state: '',
  lifecycle: 'open',
  startWhenReady: false,
  sessionModel: null,
  sessionEffort: null,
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

describe('railItems', () => {
  it('lists notes and cards, latest version only, newest first, without handoff cards', () => {
    const v1 = finding('first', 1);
    const v2 = finding('second', 3, v1.id);
    const other = finding('other', 2);
    const brief = note('brief', 0);
    const handoff = { ...finding('h', 4), kind: 'handoff' } as unknown as BoardItem;
    const rows = railItems([brief, v1, other, v2, handoff]);
    expect(rows.map((r) => [r.card.id, r.version])).toEqual([
      [v2.id, 2],
      [other.id, 1],
      [brief.id, 1],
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

describe('splitSubTasks', () => {
  it('sets open sub-tasks apart from finished ones, whoever made them', () => {
    const open = task(newTaskId(), taskId, 1);
    const finished = { ...task(newTaskId(), taskId, 2, true), lifecycle: 'done' as const };
    const split = splitSubTasks(subTaskRows(taskId, [finished, open]));
    expect(split.open.map((r) => r.task.id)).toEqual([open.id]);
    expect(split.done.map((r) => r.task.id)).toEqual([finished.id]);
  });
});

describe('chatNote', () => {
  const onChat = (text: string, minute: number): BoardItem => {
    const card = note(text, 0);
    return card.kind === 'note'
      ? { ...card, data: { ...card.data, onChat: true }, updatedAt: at(minute) }
      : card;
  };

  it('picks the latest changed note marked for the chat, and none when none is marked', () => {
    const older = onChat('older', 5);
    const newer = onChat('newer', 9);
    expect(chatNote([note('plain', 20), newer, older])?.id).toBe(newer.id);
    expect(chatNote([note('plain', 20), note('other', 30)])).toBeNull();
  });
});

describe('noteItemCount', () => {
  it('counts top-level list items, else ### headings', () => {
    expect(noteItemCount('# T\n\n- a\n- b\n  - nested\n1. c')).toBe(3);
    expect(noteItemCount('### One\ntext\n### Two')).toBe(2);
    expect(noteItemCount('```\n- not an item\n```\nplain')).toBe(0);
  });
});
