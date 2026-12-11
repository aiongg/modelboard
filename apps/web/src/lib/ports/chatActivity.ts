import type { ChatActivity, MachineId, Workspace } from '@modelboard/shared';

/**
 * A live feed of the chats of every workspace on `machine` (default: this instance) that are in
 * a turn, have finished one or wait on the user. Each snapshot replaces the last; `close` stops
 * the feed for good.
 */
export type ConnectChatActivity = (
  onSnapshot: (chats: readonly ChatActivity[], workspaces: readonly Workspace[]) => void,
  machine?: MachineId | null,
) => {
  close(): void;
};
