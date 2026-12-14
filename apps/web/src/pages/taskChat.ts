import type { AgentId, AskId, PermissionRequestId } from '@modelboard/shared';
import type { OpenInRail, TranscriptTaskView } from '../components/types.ts';
import type { AsksStore } from '../lib/state/asksStore.svelte.ts';

export interface TaskChatDeps {
  readonly asks: AsksStore;
}

/** What the chat of the task session `sessionId` adds to its transcript, over the stores. */
export const transcriptTaskView = (
  deps: TaskChatDeps,
  sessionId: AgentId,
  openInRail: OpenInRail | undefined,
): TranscriptTaskView => {
  const { asks } = deps;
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
