import type { TaskId } from '@modelboard/shared';

/** How long a parent's batch of sub-task events collects before it is sent (design §4.5). */
export const CHILD_BATCH_MS = 30_000;

export const CHILD_EVENT_KINDS = ['closed', 'stalled', 'escalated', 'idle'] as const;
export type ChildEventKind = (typeof CHILD_EVENT_KINDS)[number];

/** Something that happened to a sub-task that its parent (or requester) hears of. */
export interface ChildEvent {
  childId: TaskId;
  kind: ChildEventKind;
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

/**
 * Adds an event to `target`'s batch. The first event opens the batch, due `CHILD_BATCH_MS`
 * later, and returns that time as `opened` so the caller sets a timer; later events join it.
 * A newer event of the same sub-task and kind replaces the older one and takes on its sources.
 */
export const addChildEvent = (
  state: BatchState,
  target: TaskId,
  event: ChildEvent,
  now: number,
): { state: BatchState; opened: number | null } => {
  const next = new Map(state);
  const batch = state.get(target);
  if (batch) {
    const same = (e: ChildEvent) => e.childId === event.childId && e.kind === event.kind;
    const replaced = batch.events.filter(same).flatMap((e) => e.sourceIds);
    const events = batch.events.filter((e) => !same(e));
    const merged = { ...event, sourceIds: [...new Set([...replaced, ...event.sourceIds])] };
    next.set(target, { dueAt: batch.dueAt, events: [...events, merged] });
    return { state: next, opened: null };
  }
  const dueAt = now + CHILD_BATCH_MS;
  next.set(target, { dueAt, events: [event] });
  return { state: next, opened: dueAt };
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
