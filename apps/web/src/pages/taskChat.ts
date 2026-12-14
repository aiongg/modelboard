import type { AgentId, AskId, PermissionRequestId, TaskId } from '@modelboard/shared';
import type { OpenInRail, TranscriptTaskView } from '../components/types.ts';
import type { AsksStore } from '../lib/state/asksStore.svelte.ts';
import type { TasksStore } from '../lib/state/tasksStore.svelte.ts';

export interface TaskChatDeps {
  readonly tasks: TasksStore;
  readonly asks: AsksStore;
}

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
    onOpenInRail: openInRail,
    onOpenStep: openInRail
      ? (toolUseId) => {
          openInRail({ kind: 'step', agentId: sessionId, toolUseId });
        }
      : undefined,
  };
};
