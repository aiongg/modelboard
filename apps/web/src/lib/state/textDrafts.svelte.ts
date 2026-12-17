import { SvelteMap } from 'svelte/reactivity';
import type { KeyedStorage } from '../ports/keyedStorage.ts';

/**
 * Text typed in the task view outside a chat's composer (a to-do's first message, an answer
 * to an ask), kept across reloads until it is sent or cleared.
 */
export class TextDrafts {
  readonly #texts = new SvelteMap<string, string>();
  readonly #storage: KeyedStorage<string>;

  constructor(storage: KeyedStorage<string>) {
    this.#storage = storage;
    for (const [key, text] of storage.loadAll()) this.#texts.set(key, text);
  }

  get(key: string): string {
    return this.#texts.get(key) ?? '';
  }

  set(key: string, text: string): void {
    if (text === '') {
      this.#texts.delete(key);
      this.#storage.remove(key);
    } else {
      this.#texts.set(key, text);
      this.#storage.save(key, text);
    }
  }
}

/** The draft of a to-do's first message. */
export const todoDraftKey = (taskId: string): string => `todo:${taskId}`;
/** The first message of a new chat on a task that has chats. */
export const newChatDraftKey = (taskId: string): string => `newchat:${taskId}`;
/** The choices not sent yet for an `AskUserQuestion` permission request. */
export const questionDraftKey = (requestId: string): string => `question:${requestId}`;
/** The first message of the new chat screen. */
export const NEW_CHAT_SCREEN_DRAFT_KEY = 'newchat-screen';
/** The model and effort chosen on the new chat screen, as JSON. */
export const NEW_CHAT_SCREEN_CONFIG_KEY = 'newchat-screen-config';
