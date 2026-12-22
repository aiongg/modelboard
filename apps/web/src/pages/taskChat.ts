import {
  taskPath,
  type AgentId,
  type AskId,
  type PermissionRequestId,
  type TaskId,
} from '@modelboard/shared';
import type { OpenInRail, TranscriptTaskView, WaitingPromptView } from '../components/types.ts';
import { approvalText } from '../lib/core/askText.ts';
import type { AsksStore } from '../lib/state/asksStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import type { TasksStore } from '../lib/state/tasksStore.svelte.ts';

export interface TaskChatDeps {
  readonly asks: AsksStore;
}

/**
 * What waits on the owner in the sub-tasks of `taskId`, at any depth, for the strip above its
 * composer.
 */
export const waitingPromptViews = (
  taskId: TaskId,
  asks: AsksStore,
  tasks: TasksStore,
  projects: ProjectsStore,
): WaitingPromptView[] =>
  tasks.waitingBelow(taskId, asks.open).flatMap(({ ask, task }) => {
    const project = projects.displayOf(task.projectId);
    if (!project) return [];
    const question = ask.kind === 'question';
    const firstLine = ask.text.trim().split('\n', 1)[0] ?? '';
    return [
      {
        ...(question
          ? { label: '', main: firstLine, reason: null, rest: [], truncated: false }
          : approvalText(ask.text)),
        id: ask.id,
        projectKey: projects.taskKeyOf(task.projectId) ?? project.key,
        color: project.color,
        path: taskPath(task),
        title: task.title,
        question,
      },
    ];
  });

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
