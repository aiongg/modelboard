import {
  HandoffData,
  noteFirstLine,
  type AgentId,
  type AskId,
  type BoardItem,
  type FeedAgent,
  type PermissionRequestId,
  type TaskId,
} from '@modelboard/shared';
import type { OpenInRail, TranscriptTaskView } from '../components/types.ts';
import type { AsksStore } from '../lib/state/asksStore.svelte.ts';
import type { TasksStore } from '../lib/state/tasksStore.svelte.ts';

export interface TaskChatDeps {
  readonly tasks: TasksStore;
  readonly asks: AsksStore;
}

/**
 * The one line a chat's task packet shows as: the chat it continues by handoff (closed as this
 * one started) with its handoff card's summary, or that the packet started it.
 */
export const packetLine = (
  sessions: readonly Pick<FeedAgent, 'id' | 'title' | 'createdAt' | 'closedAt'>[],
  sessionId: AgentId,
  cards: readonly BoardItem[],
): string => {
  const own = sessions.find((s) => s.id === sessionId);
  const before = own && sessions.find((s) => s.id !== own.id && s.closedAt === own.createdAt);
  if (!before) return 'Started from the task packet';
  const card = cards.filter((c) => c.kind === 'handoff' && c.sourceSessionId === before.id).at(-1);
  const parsed = card ? HandoffData.safeParse(card.data) : null;
  const summary = parsed?.success ? noteFirstLine(parsed.data.summary) : null;
  return `Continues from ${before.title}${summary ? ` · ${summary}` : ''}`;
};

/** What the chat of `taskId`'s session `sessionId` adds to its transcript, over the stores. */
export const transcriptTaskView = (
  deps: TaskChatDeps,
  taskId: TaskId,
  sessionId: AgentId,
  openInRail: OpenInRail | undefined,
): TranscriptTaskView => {
  const { tasks, asks } = deps;
  return {
    asksFor: (requestId: PermissionRequestId) =>
      asks.get(requestId as string as AskId) !== undefined,
    onAnswer: (id, answer) => {
      asks.answer(id, answer);
    },
    get packetLine() {
      return packetLine(tasks.sessionsOf(taskId), sessionId, tasks.detail(taskId)?.cards ?? []);
    },
    onOpenInRail: openInRail,
    onOpenStep: openInRail
      ? (toolUseId) => {
          openInRail({ kind: 'step', agentId: sessionId, toolUseId });
        }
      : undefined,
  };
};
