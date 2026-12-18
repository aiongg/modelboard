import type { AgentEntry } from './agent-entry.ts';

/** How every message the agent host sends by itself in the owner's place starts. */
export const AUTOMATIC_MESSAGE_START = 'Automatic message, not from the owner:';

/**
 * The first message of a task session: the task packet the host composed (`# KEY Title`, then
 * `Task id: …`).
 */
export const isTaskPacket = (messageText: string): boolean =>
  /^# \S+ [^\n]*\nTask id: /.test(messageText);

/** First lines of the messages the agent host's task router composes. */
const ROUTED_STARTS = [
  /^Updates on sub-tasks of your task:/,
  /^Sub-task \S+ ".*" asks you \(ask /,
  /^Your ask \S+ \(".*"\) was answered by /,
];

/** A message the host routed between tasks. */
export const isRoutedMessage = (text: string): boolean => {
  const trimmed = text.trimStart();
  return ROUTED_STARTS.some((start) => start.test(trimmed));
};

/**
 * A message the owner typed: sent as the user's and stored by Modelboard, and none of the
 * messages the host sends in the owner's place (a handoff request, a task packet, a message
 * routed between tasks, an automatic one). A message that picks up an earlier chat or carries
 * attachments counts; its `text` is still what the owner typed.
 */
export const isOwnerTyped = (
  entry: AgentEntry,
): entry is Extract<AgentEntry, { kind: 'user_message' }> =>
  entry.kind === 'user_message' &&
  entry.source === 'user' &&
  entry.sent === true &&
  !entry.handoff &&
  entry.text.trim() !== '' &&
  !isTaskPacket(entry.text) &&
  !isRoutedMessage(entry.text) &&
  !entry.text.trimStart().startsWith(AUTOMATIC_MESSAGE_START);
