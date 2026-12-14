import { z } from 'zod';
import type { Agent } from './agent.ts';
import { AgentId, AskId, ItemId, ProjectId, TaskEventId, TaskId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

/** Who did something: the owner, a session (its agent id), the system, or a plugin. */
export const Actor = z.union([
  z.literal('owner'),
  z.literal('system'),
  z.string().regex(/^plugin:[a-z0-9][a-z0-9_-]{0,63}$/),
  AgentId,
]);
export type Actor = z.infer<typeof Actor>;

export const TASK_TITLE_MAX = 200;
export const TaskTitle = z.string().trim().min(1).max(TASK_TITLE_MAX);
/** The state paragraph: where things stand, short markdown. */
export const TASK_STATE_MAX = 20_000;
export const TASK_SUMMARY_MAX = 20_000;
export const TASK_LABEL_MAX = 64;
export const TASK_LABELS_MAX = 32;

export const TASK_LIFECYCLES = ['open', 'done', 'dropped'] as const;
export const TaskLifecycle = z.enum(TASK_LIFECYCLES);
export type TaskLifecycle = z.infer<typeof TaskLifecycle>;

export const CloseOutcome = z.enum(['done', 'dropped']);
export type CloseOutcome = z.infer<typeof CloseOutcome>;

export const TaskPriority = z.enum(['P0', 'P1', 'P2', 'P3']);
export type TaskPriority = z.infer<typeof TaskPriority>;

const Label = z.string().trim().min(1).max(TASK_LABEL_MAX);
const Labels = z.array(Label).max(TASK_LABELS_MAX);

/** An agent asked to close an `ownerReview` task; the owner decides. */
export const TaskReview = z.object({
  outcome: CloseOutcome,
  summary: z.string().max(TASK_SUMMARY_MAX),
  evidence: z.array(ItemId),
  requestedBy: Actor,
  requestedAt: Timestamp,
});
export type TaskReview = z.infer<typeof TaskReview>;

/** How a session's turn on the task ended, as the agent host saw it. */
export const TURN_END_KINDS = ['report', 'ask', 'close', 'handoff', 'none'] as const;
export const TurnEndKind = z.enum(TURN_END_KINDS);
export type TurnEndKind = z.infer<typeof TurnEndKind>;

export const TaskTurn = z.object({
  kind: TurnEndKind,
  at: Timestamp,
  /** The report says the task waits on its running sub-tasks. */
  waitsOnChildren: z.boolean().default(false),
  /** The turn ended on a question in prose after being told to use `ask`. */
  proseQuestion: z.boolean().default(false),
});
export type TaskTurn = z.infer<typeof TaskTurn>;

export const STALL_REASONS = [
  'no_report',
  'error',
  'usage_limit',
  'permission_denied',
  'process_died',
  'no_output',
] as const;
export const StallReason = z.enum(STALL_REASONS);
export type StallReason = z.infer<typeof StallReason>;

/** The last session ended badly; cleared when a new turn starts. */
export const TaskStall = z.object({
  reason: StallReason,
  at: Timestamp,
  detail: z.string().max(2_000).nullable().default(null),
  /** For `usage_limit`: when the limit resets, if known. */
  resetsAt: Timestamp.nullable().default(null),
});
export type TaskStall = z.infer<typeof TaskStall>;

/**
 * What follows the project key in a task's key: `40` for MD-40, `40.3` for its third sub-task,
 * `40.3.1` one level deeper.
 */
export const TaskPath = z.string().regex(/^[1-9]\d*(\.[1-9]\d*)*$/);
export type TaskPath = z.infer<typeof TaskPath>;

/**
 * A sub-task's `number`, which workers on releases before sub-task keys show as its key, starts
 * here, so it never collides with a top-level task's number.
 */
export const SUBTASK_NUMBER_BASE = 1_000_000;

/**
 * One unit of work in a project, keyed `<project key>-<path>` (`taskKey`). Its brief is its first
 * note card.
 */
export const Task = z.object({
  id: TaskId,
  projectId: ProjectId,
  /**
   * Unique per project, never reused. A top-level task's is its path, from the project's
   * counter; a sub-task's is from `SUBTASK_NUMBER_BASE` up (sub-tasks numbered before sub-task
   * keys keep their earlier, lower number).
   */
  number: z.number().int().positive(),
  /**
   * Null in events from workers on earlier releases, and for tasks they created: the key then
   * falls back to `number`.
   */
  path: TaskPath.nullable().default(null),
  parentId: TaskId.nullable(),
  /** The task whose session created this one; its asks go there first. Null: the owner's. */
  requesterId: TaskId.nullable(),
  /** Manual order among siblings, ascending; a new rank goes between its neighbours'. */
  rank: z.number(),
  title: TaskTitle,
  /** Where things stand; the agent rewrites it on each report, the owner may edit it. */
  state: z.string().max(TASK_STATE_MAX),
  lifecycle: TaskLifecycle,
  /** The host starts a session once the last dependency is done. */
  startWhenReady: z.boolean(),
  /** Agents may not close it; their close asks the owner for Review. */
  ownerReview: z.boolean(),
  priority: TaskPriority.nullable(),
  /** The owner follows it. */
  starred: z.boolean(),
  createdBy: Actor,
  /** Earlier keys of this task, e.g. from another tracker. */
  aliases: Labels,
  labels: Labels,
  /** Per plugin name, that plugin's data. */
  pluginData: z.record(z.string(), z.unknown()),
  closedBy: Actor.nullable(),
  closedAt: Timestamp.nullable(),
  closeSummary: z.string().max(TASK_SUMMARY_MAX).nullable(),
  closeEvidence: z.array(ItemId),
  review: TaskReview.nullable(),
  lastTurn: TaskTurn.nullable(),
  stall: TaskStall.nullable(),
  /** When the owner last opened the task. */
  seenAt: Timestamp.nullable(),
  /** The task this one was merged into; it was closed then, and its links lead there. */
  mergedInto: TaskId.nullable().default(null),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Task = z.infer<typeof Task>;

/** What a dependent needs of a task it waits for, which may be in another project. */
export const TaskRef = Task.pick({ id: true, projectId: true, lifecycle: true });
export type TaskRef = z.infer<typeof TaskRef>;

/**
 * What follows the project key in the task's key: its path, else (a task a worker on an earlier
 * release created) its number. '' for a task the client created that has no number yet.
 */
export const taskPath = (task: { readonly number: number; readonly path: string | null }): string =>
  task.path ?? (task.number > 0 ? String(task.number) : '');

/** `MB-142`, `MB-142.3`. */
export const taskKey = (
  projectKey: string,
  task: { readonly number: number; readonly path: string | null },
): string => `${projectKey}-${taskPath(task)}`;

/** The path of the `n`th sub-task of a task with path `parentPath`. */
export const childPath = (parentPath: string, n: number): TaskPath => `${parentPath}.${String(n)}`;

/** `{ projectKey, path }` of a key such as `MB-142.3`, or undefined when `text` is not one. */
export const parseTaskKey = (text: string): { projectKey: string; path: TaskPath } | undefined => {
  const [, projectKey, path] =
    /^([A-Za-z]{2,4})-([1-9]\d*(?:\.[1-9]\d*)*)$/.exec(text.trim()) ?? [];
  return projectKey && path ? { projectKey: projectKey.toUpperCase(), path } : undefined;
};

/** Task `taskId` waits for `dependsOnId` to be closed. Tasks of other projects allowed. */
export const TaskDependency = z.object({
  taskId: TaskId,
  dependsOnId: TaskId,
  createdAt: Timestamp,
});
export type TaskDependency = z.infer<typeof TaskDependency>;

export const ASK_KINDS = ['question', 'decision', 'approval', 'review'] as const;
export const AskKind = z.enum(ASK_KINDS);
export type AskKind = z.infer<typeof AskKind>;

/** Who answers: the owner, or the task that requested this one. */
export const AskAudience = z.enum(['owner', 'requester']);
export type AskAudience = z.infer<typeof AskAudience>;

export const ASK_TEXT_MAX = 20_000;
export const ASK_OPTIONS_MAX = 6;

export const AskOptionId = z.string().min(1).max(64);

export const AskOption = z.object({
  id: AskOptionId,
  label: z.string().trim().min(1).max(500),
  /** What choosing it leads to. */
  consequence: z.string().max(2_000).nullable().default(null),
});
export type AskOption = z.infer<typeof AskOption>;

export const AskAnswer = z.object({
  /** The option chosen; null for a free answer. */
  optionId: AskOptionId.nullable(),
  text: z.string().max(ASK_TEXT_MAX),
});
export type AskAnswer = z.infer<typeof AskAnswer>;

export const AskEscalation = z.object({
  note: z.string().max(ASK_TEXT_MAX),
  by: Actor,
  at: Timestamp,
});
export type AskEscalation = z.infer<typeof AskEscalation>;

/** A question, decision, approval or review request on a task. Nothing applies its default for the owner. */
export const Ask = z.object({
  id: AskId,
  taskId: TaskId,
  /** The session that asked; null when the system did. */
  sessionId: AgentId.nullable(),
  kind: AskKind,
  text: z.string().min(1).max(ASK_TEXT_MAX),
  options: z.array(AskOption).max(ASK_OPTIONS_MAX),
  /** The option the agent goes ahead with while a non-blocking ask waits. */
  defaultOptionId: AskOptionId.nullable(),
  /** Stops the task until answered. */
  blocking: z.boolean(),
  /** What the agent does meanwhile, for a non-blocking ask. */
  whileWaiting: z.string().max(ASK_TEXT_MAX).nullable(),
  audience: AskAudience,
  answer: AskAnswer.nullable(),
  answeredBy: Actor.nullable(),
  answeredAt: Timestamp.nullable(),
  /** The requester passed it up to the owner. */
  escalation: AskEscalation.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Ask = z.infer<typeof Ask>;

/** Opens an ask; idempotent on `id`. Without `audience`: the requester when the task has one. */
export const OpenAskInput = z.object({
  id: AskId,
  taskId: TaskId,
  sessionId: AgentId.nullable().default(null),
  kind: AskKind,
  text: z.string().min(1).max(ASK_TEXT_MAX),
  options: z.array(AskOption).max(ASK_OPTIONS_MAX).default([]),
  defaultOptionId: AskOptionId.nullable().default(null),
  blocking: z.boolean(),
  whileWaiting: z.string().max(ASK_TEXT_MAX).nullable().default(null),
  audience: AskAudience.optional(),
});
export type OpenAskInput = z.infer<typeof OpenAskInput>;

export const TASK_EVENT_TYPES = [
  'created',
  'status_changed',
  'session_started',
  'session_ended',
  'card_posted',
  'card_superseded',
  'ask_opened',
  'ask_answered',
  'ask_escalated',
  'message_sent',
  'message_received',
  'dependency_added',
  'dependency_removed',
  'dependency_closed',
  'parent_changed',
  'review_requested',
  'lifecycle_changed',
  'compacted_without_handoff',
  'merged',
  /** The title or brief changed; `{ title?, brief?, briefItemId }`, the new values. */
  'brief_changed',
] as const;
export const TaskEventType = z.enum(TASK_EVENT_TYPES);
export type TaskEventType = z.infer<typeof TaskEventType>;

/** One line of a task's journal: what happened to it, by whom. */
export const TaskEvent = z.object({
  id: TaskEventId,
  taskId: TaskId,
  at: Timestamp,
  actor: Actor,
  type: TaskEventType,
  /** Type-specific details, e.g. `{ from, to }` for a lifecycle change. */
  payload: z.record(z.string(), z.unknown()),
});
export type TaskEvent = z.infer<typeof TaskEvent>;

export const TASK_STATUSES = [
  'done',
  'dropped',
  'asks_you',
  'review',
  'stalled',
  'working',
  'queued',
  'waiting',
  'reported',
  'todo',
] as const;
export const TaskStatus = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof TaskStatus>;

/**
 * The task's live session, the one messages to the task go to: its newest open chat (one that
 * handed off is closed), else the newest.
 */
export const liveSessionOf = <
  T extends { readonly createdAt: string; readonly closedAt?: string | null },
>(
  sessions: readonly T[],
): T | undefined => {
  const newest = (list: readonly T[]): T | undefined =>
    list.reduce<T | undefined>(
      (last, s) => (last === undefined || s.createdAt > last.createdAt ? s : last),
      undefined,
    );
  return newest(sessions.filter((s) => (s.closedAt ?? null) === null)) ?? newest(sessions);
};

export interface TaskStatusInput {
  task: Pick<Task, 'lifecycle' | 'review' | 'stall' | 'lastTurn'>;
  /** The task's sessions, in any order. */
  sessions: readonly (Pick<Agent, 'status' | 'turnStartedAt' | 'createdAt'> &
    Partial<Pick<Agent, 'closedAt'>>)[];
  /** Dependencies not closed yet. */
  openDependencies: number;
  /** Sub-tasks not closed yet. */
  openChildren: number;
}

/**
 * The task's status; the first rule that matches wins: closed, a session waiting on a tool
 * permission, Review, Stalled (nothing runs or waits for a slot, or a
 * running session went quiet), Working, Queued, Waiting (an open dependency, or the last report
 * waits on open sub-tasks), Reported, To do (no session has started a turn).
 */
export const deriveTaskStatus = ({
  task,
  sessions,
  openDependencies,
  openChildren,
}: TaskStatusInput): TaskStatus => {
  if (task.lifecycle !== 'open') return task.lifecycle;
  if (sessions.some((s) => s.status === 'awaiting_permission')) return 'asks_you';
  if (task.review) return 'review';
  const running = sessions.some((s) => s.status === 'running');
  const queued = sessions.some((s) => s.status === 'queued');
  const latest = liveSessionOf(sessions);
  // A recorded stall is over once a session runs again, except a running one that went quiet.
  if (
    task.stall?.reason === 'no_output' ||
    (!running && !queued && (task.stall !== null || latest?.status === 'error'))
  ) {
    return 'stalled';
  }
  if (running) return 'working';
  if (queued) return 'queued';
  if (openDependencies > 0 || (task.lastTurn?.waitsOnChildren === true && openChildren > 0)) {
    return 'waiting';
  }
  if (task.lastTurn || sessions.some((s) => s.turnStartedAt !== null)) return 'reported';
  return 'todo';
};

/** The task reported since the owner last opened it. */
export const isTaskUnread = (task: Pick<Task, 'lastTurn' | 'seenAt'>): boolean =>
  task.lastTurn !== null && (task.seenAt === null || task.seenAt < task.lastTurn.at);

/**
 * Whether making `taskId` depend on each of `dependsOn` closes a loop. `edgesOf` returns the
 * dependencies of the tasks given (the edges out of them); it is called once per level of the
 * walk, so a store can answer it with one query.
 */
export const dependencyCycle = async (
  taskId: TaskId,
  dependsOn: readonly TaskId[],
  edgesOf: (
    ids: readonly TaskId[],
  ) => Promise<readonly Pick<TaskDependency, 'taskId' | 'dependsOnId'>[]>,
): Promise<boolean> => {
  const seen = new Set<TaskId>();
  let frontier = [...new Set(dependsOn)];
  while (frontier.length > 0) {
    if (frontier.includes(taskId)) return true;
    for (const id of frontier) seen.add(id);
    const edges = await edgesOf(frontier);
    frontier = [...new Set(edges.map((e) => e.dependsOnId))].filter((id) => !seen.has(id));
  }
  return false;
};

const BRIEF_CHANGED_HEAD =
  'The brief changed; it replaces the one you started from. Check that your work still fits it.';
const TITLE_CHANGED_HEAD = 'The title of your task changed.';
const TITLE_LINE = 'Title: ';

/** The message that tells a task's open session its title or brief changed. */
export const briefChangedMessage = (title: string | null, brief: string | null): string =>
  [
    brief === null ? TITLE_CHANGED_HEAD : BRIEF_CHANGED_HEAD,
    ...(title === null ? [] : ['', `${TITLE_LINE}${title}`]),
    ...(brief === null ? [] : ['', brief]),
  ].join('\n');

/** What a `briefChangedMessage` says changed; undefined for any other text. */
export const parseBriefChanged = (
  text: string,
): { title: string | null; brief: string | null } | undefined => {
  const [head, ...rest] = text.split('\n');
  if (head !== BRIEF_CHANGED_HEAD && head !== TITLE_CHANGED_HEAD) return undefined;
  let body = rest.join('\n').replace(/^\n/, '');
  let title: string | null = null;
  if (body.startsWith(TITLE_LINE)) {
    const end = body.indexOf('\n');
    title = body.slice(TITLE_LINE.length, end === -1 ? undefined : end);
    body = end === -1 ? '' : body.slice(end + 1).replace(/^\n/, '');
  }
  return { title, brief: head === BRIEF_CHANGED_HEAD ? body : null };
};
