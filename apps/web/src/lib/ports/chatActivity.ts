import type { ChatActivity, MachineId, Project } from '@modelboard/shared';

/**
 * A live feed of the chats of every project on `machine` (default: this instance) that are in
 * a turn, have finished one or wait on the user. Each snapshot replaces the last; `close` stops
 * the feed for good.
 */
export type ConnectChatActivity = (
  onSnapshot: (chats: readonly ChatActivity[], projects: readonly Project[]) => void,
  machine?: MachineId | null,
) => {
  close(): void;
};
