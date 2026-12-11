import type { ChatActivity, MachineId } from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';

/**
 * Chats of every workspace that are in a turn, have finished one or wait on the user, as each
 * instance's feed last sent them. The shown workspace's live stores are fresher; pages prefer
 * them.
 */
export class ChatActivityStore {
  readonly #byMachine = new SvelteMap<MachineId | null, readonly ChatActivity[]>();
  readonly chats = $derived([...this.#byMachine.values()].flat());

  /** The whole feed of one instance (`null`: this one). */
  replace(chats: readonly ChatActivity[], machine: MachineId | null = null): void {
    this.#byMachine.set(machine, chats);
  }

  /** Forgets a machine that is no longer listed. */
  drop(machine: MachineId): void {
    this.#byMachine.delete(machine);
  }
}
