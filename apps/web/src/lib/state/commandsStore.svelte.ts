import type { SlashCommand, WorkspaceId } from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import type { CommandGateway } from '../ports/commandGateway.ts';

const NONE: readonly SlashCommand[] = [];
/** A list this old is asked for again when it is next wanted. */
const FRESH_MS = 60_000;

const key = (workspaceId: WorkspaceId, account: string | null) => `${workspaceId} ${account ?? ''}`;

/** Slash commands per workspace and account, for the composer's completion. */
export class CommandsStore {
  readonly #lists = new SvelteMap<string, readonly SlashCommand[]>();
  readonly #askedAt = new SvelteMap<string, number>();
  readonly #gateway: CommandGateway;

  constructor(gateway: CommandGateway) {
    this.#gateway = gateway;
  }

  get(workspaceId: WorkspaceId, account: string | null): readonly SlashCommand[] {
    return this.#lists.get(key(workspaceId, account)) ?? NONE;
  }

  /** A failed or empty answer keeps the list at hand and is asked for again next time. */
  async load(workspaceId: WorkspaceId, account: string | null): Promise<void> {
    const at = key(workspaceId, account);
    const asked = this.#askedAt.get(at);
    if (asked !== undefined && Date.now() - asked < FRESH_MS) return;
    this.#askedAt.set(at, Date.now());
    try {
      const commands = await this.#gateway.listCommands(workspaceId, account);
      if (commands.length > 0) this.#lists.set(at, commands);
      else this.#askedAt.delete(at);
    } catch {
      // Completion is a convenience: typing and sending work without it.
      this.#askedAt.delete(at);
    }
  }
}
