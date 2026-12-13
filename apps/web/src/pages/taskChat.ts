import Paperclip from '@lucide/svelte/icons/paperclip';
import {
  HandoffData,
  ItemKind,
  noteFirstLine,
  taskKey,
  type AgentId,
  type AskId,
  type BoardItem,
  type FeedAgent,
  type PermissionRequestId,
  type TaskId,
} from '@modelboard/shared';
import type { AskView, OpenInRail, TranscriptTaskView } from '../components/types.ts';
import { itemLabel } from '../lib/core/itemChips.ts';
import type { ReportedCard } from '../lib/core/protocolLines.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { AsksStore } from '../lib/state/asksStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import type { TasksStore } from '../lib/state/tasksStore.svelte.ts';
import { askDraftKey, type TextDrafts } from '../lib/state/textDrafts.svelte.ts';
import { cardIcon } from '../railCards/registry.ts';

export interface TaskChatDeps {
  readonly tasks: TasksStore;
  readonly asks: AsksStore;
  readonly projects: ProjectsStore;
  readonly agents: Pick<AgentsStore, 'get'>;
  readonly drafts: TextDrafts;
}

/**
 * The one line a session's task packet shows as: where it continues from (the handoff card of
 * the session before), or that it is the first.
 */
export const packetLine = (
  sessions: readonly Pick<FeedAgent, 'id' | 'createdAt'>[],
  sessionId: AgentId,
  cards: readonly BoardItem[],
): string => {
  const ordered = [...sessions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const index = ordered.findIndex((s) => s.id === sessionId);
  if (index <= 0) return 'Session 1 · started from the task packet';
  const before = ordered[index - 1];
  const handoffs = cards.filter((c) => c.kind === 'handoff');
  const card =
    handoffs.find((c) => c.sourceSessionId === before?.id) ??
    handoffs.filter((c) => c.createdAt <= (ordered[index]?.createdAt ?? '')).at(-1);
  const parsed = card ? HandoffData.safeParse(card.data) : null;
  const summary = parsed?.success ? noteFirstLine(parsed.data.summary) : null;
  return `Continues from session ${String(index)}${summary ? ` · ${summary}` : ''}`;
};

/** What the chat of `taskId`'s session `sessionId` adds to its transcript, over the stores. */
export const transcriptTaskView = (
  deps: TaskChatDeps,
  taskId: TaskId,
  sessionId: AgentId,
  openInRail: OpenInRail | undefined,
): TranscriptTaskView => {
  const { tasks, asks, projects, agents, drafts } = deps;
  const cards = () => tasks.detail(taskId)?.cards ?? [];
  const agentTitle = (id: AgentId) => agents.get(id)?.title ?? null;
  return {
    ask: (id: AskId): AskView | null => {
      const ask = asks.get(id);
      if (!ask) return null;
      return {
        id: ask.id,
        kind: ask.kind,
        text: ask.text,
        options: ask.options,
        defaultOptionId: ask.defaultOptionId,
        blocking: ask.blocking,
        whileWaiting: ask.whileWaiting,
        answer: ask.answer,
        draft: drafts.get(askDraftKey(id)),
      };
    },
    asksFor: (requestId: PermissionRequestId) =>
      asks.get(requestId as string as AskId) !== undefined,
    onAskDraft: (id, text) => {
      drafts.set(askDraftKey(id), text);
    },
    onAnswer: (id, answer) => {
      asks.answer(id, answer);
    },
    taskKey: (id) => {
      const task = tasks.task(id);
      const project = task ? projects.all.get(task.projectId) : undefined;
      return task && project && task.number > 0 ? taskKey(project.key, task.number) : null;
    },
    cardChip: (card: ReportedCard) => {
      const known = card.cardId === null ? undefined : cards().find((c) => c.id === card.cardId);
      const label = known ? itemLabel(known, agentTitle) : null;
      const kind = label?.kind ?? (ItemKind.safeParse(card.kind).data ?? null);
      return {
        itemId: card.cardId ?? (`${card.kind}:${card.title ?? ''}` as BoardItem['id']),
        kind,
        title: label?.title ?? card.title ?? card.kind.replace('_', ' '),
        onBoard: card.cardId !== null,
        icon: kind === null ? Paperclip : cardIcon(kind),
      };
    },
    get packetLine() {
      return packetLine(tasks.sessionsOf(taskId), sessionId, cards());
    },
    onOpenInRail: openInRail,
    onOpenStep: openInRail
      ? (toolUseId) => {
          openInRail({ kind: 'step', agentId: sessionId, toolUseId });
        }
      : undefined,
  };
};
