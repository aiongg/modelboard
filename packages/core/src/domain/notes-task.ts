import { createHash } from 'node:crypto';
import type { ProjectId, TaskId } from '@modelboard/shared';

/**
 * Each project's "Notes" to-do: where notes go that belong to no task (loose board notes at the
 * import, and what agents in a chat post). Its id derives from the project's, so every writer
 * finds the same task without a lookup.
 */
export const NOTES_TASK_TITLE = 'Notes';

/** A UUID derived from `name`. */
const stableUuid = (name: string): string => {
  const hash = createHash('sha1').update(`modelboard:${name}`).digest();
  hash.writeUInt8((hash.readUInt8(6) & 0x0f) | 0x50, 6);
  hash.writeUInt8((hash.readUInt8(8) & 0x3f) | 0x80, 8);
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export const notesTaskId = (projectId: ProjectId | string): TaskId =>
  stableUuid(`notes-task:${projectId}`) as TaskId;
