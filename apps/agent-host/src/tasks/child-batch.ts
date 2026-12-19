import type { TaskId } from '@modelboard/shared';

/** How long a parent's batch of urgent sub-task events collects before it is sent (design §4.5). */
export const CHILD_BATCH_MS = 30_000;
/** How long routine events (sub-tasks closed as done) wait for more before they are sent. */
export const ROUTINE_BATCH_MS = 10 * 60_000;

export const CHILD_EVENT_KINDS = ['closed', 'stalled', 'escalated', 'idle'] as const;
export type ChildEventKind = (typeof CHILD_EVENT_KINDS)[number];

/** Something that happened to a sub-task that its parent (or requester) hears of. */
export interface ChildEvent {
  childId: TaskId;
  kind: ChildEventKind;
  /**
   * A sub-task closed as done: it waits up to `ROUTINE_BATCH_MS`, and the message lists it on
   * one line. Everything else (a stall, idle notice, escalation, dropped close) is urgent and
   * keeps the `CHILD_BATCH_MS` window.
   */
  routine: boolean;
  /** One line for the message. */
  text: string;
  /** What it was routed from (journal line ids, stall keys), marked delivered once sent. */
  sourceIds: readonly string[];
}

export interface Batch {
  dueAt: number;
  events: readonly ChildEvent[];
}

/** The batches waiting, by the task they go to. */
export type BatchState = ReadonlyMap<TaskId, Batch>;

export const NO_BATCHES: BatchState = new Map();

/** When a batch holding `event` is due: `CHILD_BATCH_MS` or `ROUTINE_BATCH_MS` after `now`. */
export const dueFor = (event: Pick<ChildEvent, 'routine'>, now: number): number =>
  now + (event.routine ? ROUTINE_BATCH_MS : CHILD_BATCH_MS);

/**
 * Adds an event to `target`'s batch, due at `dueAt` (`dueFor` by default). A batch already
 * waiting keeps the earlier of its due time and the new one, so an urgent event takes pending
 * routine ones with it. Returns the due time as `due` when it is new or earlier, so the caller
 * sets a timer. A newer event of the same sub-task and kind replaces the older one and takes
 * on its sources.
 */
export const addChildEvent = (
  state: BatchState,
  target: TaskId,
  event: ChildEvent,
  now: number,
  dueAt = dueFor(event, now),
): { state: BatchState; due: number | null } => {
  const next = new Map(state);
  const batch = state.get(target);
  const same = (e: ChildEvent) => e.childId === event.childId && e.kind === event.kind;
  const old = batch?.events ?? [];
  const replaced = old.filter(same).flatMap((e) => e.sourceIds);
  const merged = { ...event, sourceIds: [...new Set([...replaced, ...event.sourceIds])] };
  const due = batch ? Math.min(batch.dueAt, dueAt) : dueAt;
  next.set(target, { dueAt: due, events: [...old.filter((e) => !same(e)), merged] });
  return { state: next, due: batch && due === batch.dueAt ? null : due };
};

/** Moves `target`'s waiting batch, if any, to be due by `dueAt`; returns the new due time. */
export const hurryBatch = (
  state: BatchState,
  target: TaskId,
  dueAt: number,
): { state: BatchState; due: number | null } => {
  const batch = state.get(target);
  if (!batch || batch.dueAt <= dueAt) return { state, due: null };
  const next = new Map(state);
  next.set(target, { ...batch, dueAt });
  return { state: next, due: dueAt };
};

/** Takes the batches due at `now` out of the state. */
export const takeDueBatches = (
  state: BatchState,
  now: number,
): { state: BatchState; due: { target: TaskId; events: readonly ChildEvent[] }[] } => {
  const next = new Map(state);
  const due: { target: TaskId; events: readonly ChildEvent[] }[] = [];
  for (const [target, batch] of state) {
    if (batch.dueAt > now) continue;
    next.delete(target);
    due.push({ target, events: batch.events });
  }
  return { state: next, due };
};
