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
import type { AsksStore } from '../lib/state/asksStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import type { TasksStore } from '../lib/state/tasksStore.svelte.ts';
import { askDraftKey, type TextDrafts } from '../lib/state/textDrafts.svelte.ts';
import { cardIcon } from '../railCards/registry.ts';

export interface TaskChatDeps {
  readonly tasks: TasksStore;
  readonly asks: AsksStore;
  readonly projects: ProjectsStore;
  readonly drafts: TextDrafts;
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
  const { tasks, asks, projects, drafts } = deps;
  const cards = () => tasks.detail(taskId)?.cards ?? [];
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
      const label = known ? itemLabel(known) : null;
      const kind = label?.kind ?? ItemKind.safeParse(card.kind).data ?? null;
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
