import type { ChatActivity } from '@modelboard/shared';

/**
 * Chats of every project that are in a turn, have finished one or wait on the user, as the hub's
 * feed last sent them. The shown project's live stores are fresher; pages prefer them.
 */
export class ChatActivityStore {
  chats = $state.raw<readonly ChatActivity[]>([]);

  /** The whole feed. */
  replace(chats: readonly ChatActivity[]): void {
    this.chats = chats;
  }
}
