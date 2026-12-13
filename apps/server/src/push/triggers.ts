import type { Ask, AskId, ProjectEvent, StallReason, Task, TaskId } from '@modelboard/shared';

export type PushTrigger =
  | { kind: 'ask'; taskId: TaskId; text: string }
  | { kind: 'stalled'; taskId: TaskId; reason: StallReason }
  | { kind: 'review'; taskId: TaskId };

/** An event older than this when first seen is history (the server just started), not news. */
const FRESH_MS = 2 * 60_000;

const STALL_WORDS: Record<StallReason, string> = {
  no_report: 'no report',
  error: 'error',
  usage_limit: 'usage limit reached',
  permission_denied: 'permission denied',
  process_died: 'process died',
  no_output: 'no output',
};

/** One line saying why the owner is wanted. */
export const triggerReason = (trigger: PushTrigger): string => {
  switch (trigger.kind) {
    case 'ask':
      return `asks: ${trigger.text.replace(/\s+/g, ' ').trim()}`;
    case 'stalled':
      return `stalled: ${STALL_WORDS[trigger.reason]}`;
    case 'review':
      return 'wants review';
  }
};

/**
 * Decides which project events need the owner. It remembers what it has told about, so the
 * same ask, stall or review request does not trigger twice; the memory is per process, and
 * a trigger first seen long after it happened (a restart) is ignored.
 */
export class TriggerTracker {
  readonly #asks = new Set<AskId>();
  readonly #stalls = new Map<TaskId, string>();
  readonly #reviews = new Map<TaskId, string>();

  constructor(private readonly now: () => number = Date.now) {}

  observe(event: ProjectEvent): PushTrigger | undefined {
    if (event.type === 'ask.upserted') return this.#ask(event.ask);
    if (event.type === 'task.upserted') return this.#task(event.task);
    return undefined;
  }

  #fresh(at: string): boolean {
    return this.now() - Date.parse(at) < FRESH_MS;
  }

  #ask(ask: Ask): PushTrigger | undefined {
    if (ask.audience !== 'owner' || ask.answer !== null || this.#asks.has(ask.id)) return undefined;
    // Opened for the owner, or passed up to them; not an unrelated change to an old ask.
    const raisedAt = ask.escalation?.at ?? ask.createdAt;
    if (!this.#fresh(raisedAt)) return undefined;
    this.#asks.add(ask.id);
    return { kind: 'ask', taskId: ask.taskId, text: ask.text };
  }

  #task(task: Task): PushTrigger | undefined {
    const stallKey = task.stall?.at;
    const reviewKey = task.review?.requestedAt;
    const stalled = this.#changed(this.#stalls, task.id, stallKey);
    const review = this.#changed(this.#reviews, task.id, reviewKey);
    if (review) return { kind: 'review', taskId: task.id };
    if (stalled && task.stall)
      return { kind: 'stalled', taskId: task.id, reason: task.stall.reason };
    return undefined;
  }

  /** True when `key` is new for the task and recent; forgets the task's key when it is gone. */
  #changed(seen: Map<TaskId, string>, id: TaskId, key: string | undefined): boolean {
    if (key === undefined) {
      seen.delete(id);
      return false;
    }
    if (seen.get(id) === key) return false;
    seen.set(id, key);
    return this.#fresh(key);
  }
}
