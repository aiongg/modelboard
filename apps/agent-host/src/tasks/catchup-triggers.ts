import type { ProjectEvent, TaskId } from '@modelboard/shared';

/**
 * The task whose catch-up an event should refresh by itself: a session handed off, or the task
 * closed. A task merged into another has no chats left to read.
 */
export const catchupRefreshFor = (event: ProjectEvent): TaskId | null => {
  if (event.type !== 'task.event') return null;
  const { type, taskId, payload } = event.event;
  if (type === 'session_ended') return taskId;
  const closed = payload['to'] === 'done' || payload['to'] === 'dropped';
  if (type === 'lifecycle_changed' && closed && payload['mergedInto'] === undefined) return taskId;
  return null;
};
