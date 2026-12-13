import {
  placeOnBoard,
  removeFromBoard,
  type Ask,
  type AgentId,
  type AskAnswer,
  type AskId,
  type BoardSlot,
  type BoardSlotRef,
  type CloseTaskInput,
  type CreateTaskInput,
  type FeedAgent,
  type ProjectId,
  type StartTaskSessionInput,
  type Task,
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
  | { readonly kind: 'seen'; readonly taskId: TaskId; readonly at: Timestamp }
  /** Starts a session; `input.sessionId` makes a repeat start nothing more. */
  | { readonly kind: 'start'; readonly taskId: TaskId; readonly input: StartTaskSessionInput }
  /** A chat becomes the task's first session ("Make a task"). */
  | { readonly kind: 'adopt'; readonly taskId: TaskId; readonly agentId: AgentId }
  /** The owner is done with a chat: it leaves the lists and the board, and its agent stops. */
  | { readonly kind: 'closeChat'; readonly agentId: AgentId }
  | {
      readonly kind: 'answer';
      readonly askId: AskId;
      readonly answer: AskAnswer;
      readonly at: Timestamp;
    }
  | { readonly kind: 'place'; readonly ref: BoardSlotRef; readonly index: number }
  | { readonly kind: 'remove'; readonly ref: BoardSlotRef };

/** Writes of one task, one ask, or the board run in order; others run independently. */
export const writeLane = (write: TaskWrite): string => {
  switch (write.kind) {
    case 'create':
      return `task:${write.input.id}`;
    case 'answer':
      return `ask:${write.askId}`;
    case 'place':
    case 'remove':
      return 'board';
    case 'closeChat':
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
  parentId: write.input.parentId ?? null,
  requesterId: null,
  rank: write.input.rank ?? 0,
  title: write.input.title,
  state: '',
  lifecycle: 'open',
  startWhenReady: write.input.startWhenReady ?? false,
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
        };
        break;
      case 'seen':
        if (shown.seenAt === null || shown.seenAt < write.at)
          shown = { ...shown, seenAt: write.at };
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
  const isChat = (s: BoardSlot): boolean =>
    s.ref.kind === 'chat' && s.ref.id === agentId && s.ref.machine === null;
  const hasTask = slots.some(
    (s) => s.ref.kind === 'task' && s.ref.id === taskId && s.ref.machine === null,
  );
  return slots.flatMap((s): BoardSlot[] => {
    if (!isChat(s)) return [s];
    return hasTask ? [] : [{ index: s.index, ref: { kind: 'task', id: taskId, machine: null } }];
  });
};

/** The board's slots with the pending places and removes applied; a place that overflows is skipped. */
export const withSlotWrites = (
  slots: readonly BoardSlot[],
  writes: readonly TaskWrite[],
): BoardSlot[] => {
  let shown = [...slots];
  for (const write of writes) {
    if (write.kind === 'place') shown = placeOnBoard(shown, write.ref, write.index) ?? shown;
    else if (write.kind === 'remove') shown = removeFromBoard(shown, write.ref);
    else if (write.kind === 'adopt') shown = adoptOnBoard(shown, write.agentId, write.taskId);
    else if (write.kind === 'closeChat') {
      shown = removeFromBoard(shown, { kind: 'chat', id: write.agentId, machine: null });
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
 * Agents with the pending adoptions and closes applied: a chat being made a task shows as its
 * session, a chat being closed is gone.
 */
export const agentsWithWrites = <T extends Pick<FeedAgent, 'id' | 'taskId'>>(
  agents: ReadonlyMap<AgentId, T>,
  writes: readonly TaskWrite[],
): ReadonlyMap<AgentId, T> => {
  const changes = writes.filter((w) => w.kind === 'adopt' || w.kind === 'closeChat');
  if (changes.length === 0) return agents;
  const shown = new Map(agents);
  for (const write of changes) {
    const agent = shown.get(write.agentId);
    if (agent?.taskId !== null) continue;
    if (write.kind === 'closeChat') shown.delete(write.agentId);
    else if (write.kind === 'adopt') shown.set(write.agentId, { ...agent, taskId: write.taskId });
  }
  return shown;
};

/** Every task with the pending writes applied, tasks only created so far included. */
export const tasksWithWrites = (
  tasks: ReadonlyMap<TaskId, Task>,
  writes: readonly TaskWrite[],
): Map<TaskId, Task> => {
  const ids = new Set(tasks.keys());
  for (const w of writes) if (w.kind === 'create') ids.add(w.input.id);
  return new Map(
    [...ids].flatMap((id) => {
      const task = withTaskWrites(tasks.get(id), id, writes);
      return task ? [[id, task] as const] : [];
    }),
  );
};

/** The first slot no item fills. */
export const firstEmptySlot = (slots: readonly BoardSlot[]): number => {
  const taken = new Set(slots.map((s) => s.index));
  let index = 0;
  while (taken.has(index)) index++;
  return index;
};
