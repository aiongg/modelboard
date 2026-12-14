import type { AgentEntry, MessageAttachment } from '@modelboard/shared';
import type { TranscriptGroup } from './transcript.ts';

/** The line the agent host puts in a message's text for each image; an image can't be restored. */
const IMAGE_LINE = '[image]';

/**
 * A chat can be forked before this group: one of the owner's own messages, stored by the
 * server. Not a handoff request or a task packet, which the owner did not write.
 */
export const canFork = (group: TranscriptGroup): boolean =>
  group.kind === 'user' &&
  group.source === 'user' &&
  group.delivery === 'delivered' &&
  group.handoff === null &&
  group.packet === null;

/** What a fork's composer starts with: the message's text and the board items it carried. */
export const forkDraft = (
  entry: Extract<AgentEntry, { kind: 'user_message' }>,
): { text: string; attachments: readonly MessageAttachment[] } => ({
  text: entry.text
    .split('\n')
    .filter((line) => line.trim() !== IMAGE_LINE)
    .join('\n')
    .trim(),
  attachments: entry.attachments.filter((a) => a.item !== null).map(({ itemId }) => ({ itemId })),
});
