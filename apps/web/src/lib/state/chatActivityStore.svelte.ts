import type { ChatActivity } from '@modelboard/shared';

/**
 * Chats of every workspace that are in a turn, have finished one or wait on the user, as the
 * server's feed last sent them. The shown workspace's live stores are fresher; pages prefer them.
 */
export class ChatActivityStore {
  chats = $state.raw<readonly ChatActivity[]>([]);

  replace(chats: readonly ChatActivity[]): void {
    this.chats = chats;
  }
}
