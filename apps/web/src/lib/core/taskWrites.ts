import {
  placeOnBoard,
  removeManyFromBoard,
  restoreOnBoard,
  removeFromBoard,
  type AccountRef,
  type AccountSwitchPlan,
  type Agent,
  type Ask,
  type AgentId,
  type AskAnswer,
  type AskId,
  type BoardSlot,
  type BoardSlotRef,
  type CloseTaskInput,
  type CreateTaskInput,
  type FeedAgent,
  type FolderOp,
  type ProjectId,
  type StartTaskSessionInput,
  type Task,
  type TaskEventId,
  type TaskId,
  type Timestamp,
  type UpdateTaskPatch,
} from '@modelboard/shared';
import { definedFields } from './objects.ts';

/** A write the owner made that the server may not have yet. Every one is safe to repeat. */
export type TaskWrite =
  | {
      readonly kind: 'create';
      readonly projectId: ProjectId;
      readonly input: CreateTaskInput;
      readonly at: Timestamp;
    }
  | { readonly kind: 'update'; readonly taskId: TaskId; readonly patch: UpdateTaskPatch }
  | {
      readonly kind: 'close';
      readonly taskId: TaskId;
      readonly input: CloseTaskInput;
      readonly at: Timestamp;
    }
  | { readonly kind: 'reopen'; readonly taskId: TaskId; readonly comment: string }
  /** The owner's new brief; the task's open session hears of it once, by `changeId`. */
  | {
      readonly kind: 'brief';
      readonly taskId: TaskId;
      readonly changeId: TaskEventId;
      readonly text: string;
    }
  /** Merges the task into `into`: its sessions, cards and sub-tasks move there, and it closes. */
  | {
      readonly kind: 'merge';
      readonly taskId: TaskId;
      readonly into: TaskId;
      readonly at: Timestamp;
    }
  /**
   * Moves the open chats of the task and its sub-tasks to `account` (null: the active one);
   * `plan` is the preview the owner applied, which the chats show until the server answers.
   */
  | {
      readonly kind: 'switchAccount';
      readonly id: string;
      readonly taskId: TaskId;
      readonly account: AccountRef | null;
      readonly handoffAboveTokens: number;
      readonly plan: AccountSwitchPlan;
      /** The account's label when applied, for the notice. */
      readonly label: string;
    }
  | { readonly kind: 'seen'; readonly taskId: TaskId; readonly at: Timestamp }
  /** Starts a session; `input.sessionId` makes a repeat start nothing more. */
  | { readonly kind: 'start'; readonly taskId: TaskId; readonly input: StartTaskSessionInput }
  /** A chat becomes the task's first session ("Make a task"). */
  | { readonly kind: 'adopt'; readonly taskId: TaskId; readonly agentId: AgentId }
  /** The owner is done with a chat: it leaves the lists and the board, and its agent stops. */
  | { readonly kind: 'closeChat'; readonly agentId: AgentId; readonly at: Timestamp }
  /** Undoes a close: the chat comes back, onto board slot `slot` when it was pinned. */
  | { readonly kind: 'reopenChat'; readonly agentId: AgentId; readonly slot: number | null }
  | {
      readonly kind: 'answer';
      readonly askId: AskId;
      readonly answer: AskAnswer;
      readonly at: Timestamp;
    }
  /** `at`: when the owner placed it, shown as its `pinnedAt` until the server answers. */
  | {
      readonly kind: 'place';
      readonly ref: BoardSlotRef;
      readonly index: number;
      readonly at?: Timestamp;
    }
  | { readonly kind: 'remove'; readonly ref: BoardSlotRef }
  /** Unpins several at once ("Unpin all" of the idle pins). */
  | { readonly kind: 'removeMany'; readonly refs: readonly BoardSlotRef[] }
  /** Puts slots back as they were, times included: Undo of `removeMany`. */
  | { readonly kind: 'restore'; readonly slots: readonly BoardSlot[] }
  | { readonly kind: 'folderOp'; readonly op: FolderOp };

/**
 * Writes of one task, one ask, the board, or the project folders run in order; others run
 * independently.
 */
export const writeLane = (write: TaskWrite): string => {
  switch (write.kind) {
    case 'create':
      return `task:${write.input.id}`;
    case 'answer':
      return `ask:${write.askId}`;
    case 'place':
    case 'remove':
    case 'removeMany':
    case 'restore':
      return 'board';
    case 'folderOp':
      return 'folders';
    case 'closeChat':
    case 'reopenChat':
      return `chat:${write.agentId}`;
    default:
      return `task:${write.taskId}`;
  }
};

/** A task as shown before the server answers its create; `number` 0 means not numbered yet. */
const draftTask = (write: Extract<TaskWrite, { kind: 'create' }>): Task => ({
  id: write.input.id,
  projectId: write.projectId,
  number: 0,
  path: null,
  parentId: write.input.parentId ?? null,
  requesterId: null,
  rank: write.input.rank ?? 0,
  title: write.input.title,
  state: '',
  lifecycle: 'open',
  startWhenReady: write.input.startWhenReady ?? false,
  sessionModel: write.input.sessionModel ?? null,
  sessionEffort: write.input.sessionEffort ?? null,
  ownerReview: write.input.ownerReview ?? false,
  priority: write.input.priority ?? null,
  starred: write.input.starred ?? false,
  createdBy: 'owner',
  aliases: write.input.aliases ?? [],
  labels: write.input.labels ?? [],
  pluginData: {},
  closedBy: null,
  closedAt: null,
  closeSummary: null,
  closeEvidence: [],
  review: null,
  lastTurn: null,
  stall: null,
  seenAt: write.at,
  mergedInto: null,
  createdAt: write.at,
  updatedAt: write.at,
});

/** `task` (undefined: not known yet) with the pending `writes` applied, oldest first. */
export const withTaskWrites = (
  task: Task | undefined,
  taskId: TaskId,
  writes: readonly TaskWrite[],
): Task | undefined => {
  let shown = task;
  for (const write of writes) {
    if (write.kind === 'create') {
      if (write.input.id === taskId) shown ??= draftTask(write);
      continue;
    }
    if (!shown || !('taskId' in write) || write.taskId !== taskId) continue;
    switch (write.kind) {
      case 'update':
        shown = { ...shown, ...definedFields(write.patch) };
        break;
      case 'close':
        shown = {
          ...shown,
          lifecycle: write.input.outcome,
          closedBy: 'owner',
          closedAt: write.at,
          closeSummary: write.input.summary,
          closeEvidence: write.input.evidence,
          review: null,
        };
        break;
      case 'reopen':
        shown = {
          ...shown,
          lifecycle: 'open',
          closedBy: null,
          closedAt: null,
          closeSummary: null,
          closeEvidence: [],
          mergedInto: null,
        };
        break;
      case 'seen':
        if (shown.seenAt === null || shown.seenAt < write.at)
          shown = { ...shown, seenAt: write.at };
        break;
      case 'merge':
        if (shown.mergedInto !== null) break;
        shown = {
          ...shown,
          lifecycle: 'dropped',
          closedBy: 'owner',
          closedAt: write.at,
          closeSummary: null,
          closeEvidence: [],
          review: null,
          mergedInto: write.into,
        };
        break;
    }
  }
  return shown;
};

/** `ask` with a pending answer applied. */
export const withAskWrites = (ask: Ask, writes: readonly TaskWrite[]): Ask => {
  let shown = ask;
  for (const write of writes) {
    if (write.kind !== 'answer' || write.askId !== ask.id || shown.answer !== null) continue;
    shown = { ...shown, answer: write.answer, answeredBy: 'owner', answeredAt: write.at };
  }
  return shown;
};

/** A chat's tile becomes its task's, as the server's adopt does. */
const adoptOnBoard = (slots: BoardSlot[], agentId: AgentId, taskId: TaskId): BoardSlot[] => {
  const isChat = (s: BoardSlot): boolean => s.ref.kind === 'chat' && s.ref.id === agentId;
  const hasTask = slots.some((s) => s.ref.kind === 'task' && s.ref.id === taskId);
  return slots.flatMap((s): BoardSlot[] => {
    if (!isChat(s)) return [s];
    return hasTask ? [] : [{ ...s, ref: { kind: 'task', id: taskId } }];
  });
};

/** The board's slots with the pending places and removes applied; a place that overflows is skipped. */
export const withSlotWrites = (
  slots: readonly BoardSlot[],
  writes: readonly TaskWrite[],
): BoardSlot[] => {
  let shown = [...slots];
  for (const write of writes) {
    if (write.kind === 'place') {
      shown = placeOnBoard(shown, write.ref, write.index, { pinnedAt: write.at ?? null }) ?? shown;
    } else if (write.kind === 'remove') shown = removeFromBoard(shown, write.ref);
    else if (write.kind === 'removeMany') shown = removeManyFromBoard(shown, write.refs);
    else if (write.kind === 'restore') shown = restoreOnBoard(shown, write.slots);
    else if (write.kind === 'adopt') shown = adoptOnBoard(shown, write.agentId, write.taskId);
    else if (write.kind === 'closeChat') {
      shown = removeFromBoard(shown, { kind: 'chat', id: write.agentId });
    } else if (write.kind === 'reopenChat' && write.slot !== null) {
      shown = placeOnBoard(shown, { kind: 'chat', id: write.agentId }, write.slot) ?? shown;
    }
  }
  return shown;
};

/**
 * An agent as an event reports it, merged with what was known. Workers on earlier releases
 * send agents without `taskId` and `role`, which read as null; such an event keeps the known
 * values. Only a snapshot may clear them.
 */
export const mergeFeedAgent = <T extends Pick<FeedAgent, 'taskId' | 'role'>>(
  known: T | undefined,
  incoming: T,
): T =>
  known === undefined
    ? incoming
    : {
        ...incoming,
        taskId: incoming.taskId ?? known.taskId,
        role: incoming.role ?? known.role,
      };

/**
 * Agents with the pending adoptions, closes and merges applied: a chat being made a task shows
 * as its session, a chat being closed is gone, a chat of a task being closed shows as closed, a
 * merged task's sessions are the other task's.
 */
export const agentsWithWrites = <
  T extends Pick<FeedAgent, 'id' | 'taskId'> & Partial<Pick<FeedAgent, 'closedAt'>>,
>(
  agents: ReadonlyMap<AgentId, T>,
  writes: readonly TaskWrite[],
): ReadonlyMap<AgentId, T> => {
  // A reopen undoes the closes before it.
  const reopened = (agentId: AgentId, at: number) =>
    writes.some((r, after) => after > at && r.kind === 'reopenChat' && r.agentId === agentId);
  const changes = writes.filter(
    (w, at): w is Extract<TaskWrite, { kind: 'adopt' | 'closeChat' | 'merge' }> =>
      w.kind === 'adopt' ||
      w.kind === 'merge' ||
      (w.kind === 'closeChat' && !reopened(w.agentId, at)),
  );
  if (changes.length === 0) return agents;
  const shown = new Map(agents);
  for (const write of changes) {
    if (write.kind === 'merge') {
      for (const [id, agent] of shown) {
        if (agent.taskId === write.taskId) shown.set(id, { ...agent, taskId: write.into });
      }
      continue;
    }
    const agent = shown.get(write.agentId);
    if (agent === undefined) continue;
    if (write.kind === 'closeChat') {
      if (agent.taskId === null) shown.delete(write.agentId);
      else if ((agent.closedAt ?? null) === null) {
        shown.set(write.agentId, { ...agent, closedAt: write.at });
      }
    } else if (agent.taskId === null) shown.set(write.agentId, { ...agent, taskId: write.taskId });
  }
  return shown;
};

/** `agent` as the pending account switches leave it: on the target, starting fresh if large. */
export const withAccountSwitches = <T extends Pick<Agent, 'id' | 'account' | 'freshStart'>>(
  agent: T,
  writes: readonly TaskWrite[],
): T => {
  let shown = agent;
  for (const write of writes) {
    if (write.kind !== 'switchAccount') continue;
    const handOff = write.plan.handOff.includes(agent.id);
    if (write.plan.switch.includes(agent.id)) {
      shown = { ...shown, account: write.account, freshStart: null };
    } else if (handOff || write.plan.fresh.includes(agent.id)) {
      const from = shown.freshStart?.from ?? shown.account;
      shown = { ...shown, account: write.account, freshStart: { from, handOff } };
    }
  }
  return shown;
};

/** Deeper than any real tree: stops a walk should a loop get into the parents. */
const DEPTH_MAX = 1_000;

/**
 * The tree after `source` merged into `into`, as the server leaves it: a target below the
 * source takes the source's place, and the source's sub-tasks go under the target. Applying it
 * again changes nothing.
 */
export const mergeInTree = (tasks: Map<TaskId, Task>, source: TaskId, into: TaskId): void => {
  const from = tasks.get(source);
  const target = tasks.get(into);
  if (!from || !target) return;
  let up = target.parentId;
  for (let depth = 0; up !== null && up !== source && depth < DEPTH_MAX; depth++) {
    up = tasks.get(up)?.parentId ?? null;
  }
  if (up === source) tasks.set(into, { ...target, parentId: from.parentId, rank: from.rank });
  for (const [id, task] of tasks) {
    if (id !== into && task.parentId === source) tasks.set(id, { ...task, parentId: into });
  }
};

/** Every task with the pending writes applied, tasks only created so far included. */
export const tasksWithWrites = (
  tasks: ReadonlyMap<TaskId, Task>,
  writes: readonly TaskWrite[],
): Map<TaskId, Task> => {
  const ids = new Set(tasks.keys());
  for (const w of writes) if (w.kind === 'create') ids.add(w.input.id);
  const shown = new Map(
    [...ids].flatMap((id) => {
      const task = withTaskWrites(tasks.get(id), id, writes);
      return task ? [[id, task] as const] : [];
    }),
  );
  for (const w of writes) if (w.kind === 'merge') mergeInTree(shown, w.taskId, w.into);
  return shown;
};

/** The first slot no item fills. */
export const firstEmptySlot = (slots: readonly BoardSlot[]): number => {
  const taken = new Set(slots.map((s) => s.index));
  let index = 0;
  while (taken.has(index)) index++;
  return index;
};
