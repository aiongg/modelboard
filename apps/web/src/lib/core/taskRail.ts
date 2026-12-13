import {
  NOTE_DEFAULT_DATA,
  NOT_A_CARD,
  type BoardId,
  type BoardItem,
  type CreateBoardItemInput,
  type ItemId,
  type NoteItem,
  type Task,
  type TaskEvent,
  type TaskEventType,
  type TaskId,
  type Timestamp,
  type UpdateBoardItemPatch,
} from '@modelboard/shared';

/** A board write not sent yet, as far as a task's cards are concerned. */
export type CardWrite =
  | {
      readonly kind: 'createItem';
      readonly itemId: ItemId;
      readonly boardId: BoardId;
      readonly input: CreateBoardItemInput;
    }
  | { readonly kind: 'updateItem'; readonly itemId: ItemId; readonly patch: UpdateBoardItemPatch }
  | { readonly kind: 'deleteItem'; readonly itemId: ItemId };

const isCardWrite = (op: CardWrite | { readonly kind: string }): op is CardWrite =>
  op.kind === 'createItem' || op.kind === 'updateItem' || op.kind === 'deleteItem';

/** A note card the owner added, as shown until the server has it. */
const draftNote = (op: Extract<CardWrite, { kind: 'createItem' }>, at: Timestamp): NoteItem => {
  const data = op.input.kind === 'note' ? op.input.data : undefined;
  return {
    ...NOT_A_CARD,
    id: op.itemId,
    boardId: op.boardId,
    x: 0,
    y: 0,
    width: 288,
    height: 240,
    z: 0,
    taskId: op.input.taskId ?? null,
    kind: 'note',
    data: { text: data?.text ?? '', color: data?.color ?? NOTE_DEFAULT_DATA.color },
    createdAt: at,
    updatedAt: at,
  };
};

/**
 * `taskId`'s cards with the board writes not sent yet applied, oldest first: notes the owner
 * added, edits to their data, deletions. Other writes pass through untouched.
 */
export const cardsWithWrites = (
  cards: readonly BoardItem[],
  taskId: TaskId,
  ops: readonly (CardWrite | { readonly kind: string })[],
  now: Timestamp,
): BoardItem[] => {
  let shown = [...cards];
  for (const op of ops) {
    if (!isCardWrite(op)) continue;
    switch (op.kind) {
      case 'createItem':
        if (op.input.kind === 'note' && op.input.taskId === taskId) {
          if (!shown.some((c) => c.id === op.itemId)) shown.push(draftNote(op, now));
        }
        break;
      case 'updateItem': {
        const data = op.patch.data;
        if (!data) break;
        // Kinds validate their data on the server; locally a merge is what the edit shows.
        shown = shown.map((c) =>
          c.id === op.itemId ? ({ ...c, data: { ...c.data, ...data } } as BoardItem) : c,
        );
        break;
      }
      case 'deleteItem':
        shown = shown.filter((c) => c.id !== op.itemId);
        break;
    }
  }
  return shown;
};

/** Upserts `card` into a task's cards, oldest first; a card moved to another task leaves. */
export const withCard = (
  cards: readonly BoardItem[],
  taskId: TaskId,
  card: BoardItem,
): BoardItem[] => {
  const others = cards.filter((c) => c.id !== card.id);
  if (card.taskId !== taskId) return others;
  return [...others, card].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
};

/** The headings of the notes agents keep on every task, in the order the rail shows them. */
const KEPT_NOTES = ['brief', 'plan', 'open questions'];

/** Where a note's first line puts it among `KEPT_NOTES`; -1 for any other note. */
const keptRank = (note: NoteItem): number => {
  const first = note.data.text.trimStart().split('\n', 1)[0] ?? '';
  const heading = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(first)?.[1]?.toLowerCase() ?? '';
  return KEPT_NOTES.indexOf(heading);
};

/**
 * The task's notes: the brief (its first note), then the Brief, Plan and Open questions notes
 * agents keep, then the others, oldest first.
 */
export const railNotes = (cards: readonly BoardItem[]): NoteItem[] => {
  const notes = cards.filter((c): c is NoteItem => c.kind === 'note');
  const [brief, ...rest] = notes;
  if (brief === undefined) return [];
  const rank = (n: NoteItem) => {
    const r = keptRank(n);
    return r === -1 ? KEPT_NOTES.length : r;
  };
  // Array.prototype.sort is stable, so notes of one rank stay oldest first.
  return [brief, ...rest.sort((a, b) => rank(a) - rank(b))];
};

/** A card as the rail lists it. */
export interface RailCardRow {
  readonly card: BoardItem;
  /** 1 for a card that replaces none; each newer version counts one up. */
  readonly version: number;
}

/** The cards that `id` replaced, newest first. */
export const earlierVersions = (cards: readonly BoardItem[], id: ItemId): BoardItem[] => {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const chain: BoardItem[] = [];
  const seen = new Set<ItemId>([id]);
  let next = byId.get(id)?.supersedesId ?? null;
  while (next !== null && !seen.has(next)) {
    seen.add(next);
    const card = byId.get(next);
    if (!card) break;
    chain.push(card);
    next = card.supersedesId;
  }
  return chain;
};

/**
 * The task's cards other than notes, newest first, pinned ones ahead: only the latest version
 * of each, numbered. Earlier versions are reached from their successor (`earlierVersions`).
 */
export const railCards = (cards: readonly BoardItem[]): RailCardRow[] => {
  const replaced = new Set(cards.flatMap((c) => (c.supersedesId ? [c.supersedesId] : [])));
  return cards
    .filter((c) => c.kind !== 'note' && !replaced.has(c.id))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt))
    .map((card) => ({ card, version: earlierVersions(cards, card.id).length + 1 }));
};

/** A sub-task row: the task and how deep it sits under the shown one (0: a direct child). */
export interface SubTaskRow {
  readonly task: Task;
  readonly depth: number;
}

/** Sub-tasks as the rail lists them: the owner's, nested, and the ones agents made. */
export interface SubTaskRows {
  readonly mine: readonly SubTaskRow[];
  /** Direct children an agent or plugin made, each with its own sub-tasks; shown collapsed. */
  readonly byAgents: readonly SubTaskRow[];
}

/**
 * `taskId`'s sub-tasks from `tasks` (any set holding its descendants; the same task twice keeps
 * the later update), by rank. Agent-made children and their sub-tasks go to `byAgents`.
 */
export const subTaskRows = (taskId: TaskId, tasks: readonly Task[]): SubTaskRows => {
  const latest = new Map<TaskId, Task>();
  for (const t of tasks) {
    const known = latest.get(t.id);
    if (!known || known.updatedAt <= t.updatedAt) latest.set(t.id, t);
  }
  const children = new Map<TaskId, Task[]>();
  for (const t of latest.values()) {
    if (t.parentId === null) continue;
    const list = children.get(t.parentId) ?? [];
    list.push(t);
    children.set(t.parentId, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.rank - b.rank);

  const seen = new Set<TaskId>([taskId]);
  const tree = (parent: TaskId, depth: number): SubTaskRow[] =>
    (children.get(parent) ?? []).flatMap((task) => {
      if (seen.has(task.id)) return [];
      seen.add(task.id);
      return [{ task, depth }, ...tree(task.id, depth + 1)];
    });

  const direct = children.get(taskId) ?? [];
  const mine: SubTaskRow[] = [];
  const byAgents: SubTaskRow[] = [];
  for (const task of direct) {
    seen.add(task.id);
    const rows = [{ task, depth: 0 }, ...tree(task.id, 1)];
    (task.createdBy === 'owner' ? mine : byAgents).push(...rows);
  }
  return { mine, byAgents };
};

const JOURNAL_PHRASES: Readonly<Record<TaskEventType, string>> = {
  created: 'created the task',
  status_changed: 'changed the status',
  session_started: 'started a session',
  session_ended: 'ended a session',
  card_posted: 'posted a card',
  card_superseded: 'replaced a card',
  ask_opened: 'asked',
  ask_answered: 'answered',
  ask_escalated: 'passed a question on',
  message_sent: 'sent a message',
  message_received: 'got a message',
  dependency_added: 'added a dependency',
  dependency_removed: 'removed a dependency',
  dependency_closed: 'a dependency closed',
  parent_changed: 'moved the task',
  review_requested: 'asked for review',
  lifecycle_changed: 'changed the lifecycle',
  compacted_without_handoff: 'compacted without a handoff',
  merged: 'merged a task into this one',
};

const JOURNAL_DETAIL_MAX = 80;

/** What a journal line says after its actor: "closed it: done", "asked: Which port?". */
export const journalText = (event: Pick<TaskEvent, 'type' | 'payload'>): string => {
  const phrase = JOURNAL_PHRASES[event.type];
  const { to, outcome, text, key } = event.payload;
  if (event.type === 'merged' && typeof key === 'string') return `merged ${key} into this task`;
  const detail = [to, outcome, text].find((v): v is string => typeof v === 'string' && v !== '');
  if (detail === undefined) return phrase;
  const short =
    detail.length > JOURNAL_DETAIL_MAX ? `${detail.slice(0, JOURNAL_DETAIL_MAX)}…` : detail;
  return `${phrase}: ${short}`;
};
