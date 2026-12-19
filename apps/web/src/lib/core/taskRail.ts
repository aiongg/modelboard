import {
  NOTE_DEFAULT_DATA,
  NOT_A_CARD,
  type BoardId,
  type BoardItem,
  type CreateBoardItemInput,
  type ItemId,
  type NoteItem,
  type Task,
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
    pinned: op.input.pinned ?? false,
    sourceSessionId: op.input.sourceSessionId ?? null,
    supersedesId: op.input.supersedesId ?? null,
    kind: 'note',
    data: { ...data, text: data?.text ?? '', color: data?.color ?? NOTE_DEFAULT_DATA.color },
    createdAt: at,
    updatedAt: at,
  };
};

/**
 * `taskId`'s cards with the board writes not sent yet applied, oldest first: notes the owner
 * added, edits to their data and pin, deletions. Other writes pass through untouched.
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
        const { data, pinned } = op.patch;
        if (!data && pinned === undefined) break;
        // Kinds validate their data on the server; locally a merge is what the edit shows.
        shown = shown.map((c) =>
          c.id === op.itemId
            ? ({
                ...c,
                ...(pinned !== undefined && { pinned }),
                ...(data && { data: { ...c.data, ...data } }),
              } as BoardItem)
            : c,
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
 * Everything the task keeps, notes included and handoff cards left out, newest first, pinned
 * ones ahead: only the latest version of each, numbered. Earlier versions are reached from
 * their successor (`earlierVersions`).
 */
export const railItems = (cards: readonly BoardItem[]): RailCardRow[] => {
  const replaced = new Set(cards.flatMap((c) => (c.supersedesId ? [c.supersedesId] : [])));
  return cards
    .filter((c) => c.kind !== 'handoff' && !replaced.has(c.id))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt))
    .map((card) => ({ card, version: earlierVersions(cards, card.id).length + 1 }));
};

/** The note shown as a strip on the task's chat: the latest changed one marked for it, or null. */
export const chatNote = (cards: readonly BoardItem[]): NoteItem | null => {
  const replaced = new Set(cards.flatMap((c) => (c.supersedesId ? [c.supersedesId] : [])));
  let shown: NoteItem | null = null;
  for (const card of cards) {
    if (card.kind !== 'note' || card.data.onChat !== true || replaced.has(card.id)) continue;
    if (shown === null || card.updatedAt > shown.updatedAt) shown = card;
  }
  return shown;
};

/**
 * How many items a note lists: its top-level list items, else its `###` headings; 0 when it has
 * neither. Fenced code is skipped.
 */
export const noteItemCount = (text: string): number => {
  let items = 0;
  let headings = 0;
  let fenced = false;
  for (const line of text.split('\n')) {
    if (/^(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    if (/^(?:[-*+]|\d+[.)])[ \t]+\S/.test(line)) items += 1;
    else if (/^###[ \t]+\S/.test(line)) headings += 1;
  }
  return items > 0 ? items : headings;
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

/** The sub-tasks to show: open ones, and the rest (done, dropped, merged) to fold away. */
export const splitSubTasks = (
  rows: SubTaskRows,
): { readonly open: readonly SubTaskRow[]; readonly done: readonly SubTaskRow[] } => {
  const all = [...rows.mine, ...rows.byAgents];
  return {
    open: all.filter((r) => r.task.lifecycle === 'open'),
    done: all.filter((r) => r.task.lifecycle !== 'open'),
  };
};
