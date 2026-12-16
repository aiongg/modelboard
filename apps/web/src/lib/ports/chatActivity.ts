import type { ChatActivity, Project } from '@modelboard/shared';

/**
 * A live feed of the chats of every project that are in a turn, have finished one or wait on
 * the user. Each snapshot replaces the last; `close` stops the feed for good.
 */
export type ConnectChatActivity = (
  onSnapshot: (chats: readonly ChatActivity[], projects: readonly Project[]) => void,
) => {
  close(): void;
};
