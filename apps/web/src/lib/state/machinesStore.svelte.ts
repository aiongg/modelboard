import type { MachineId, MachineSummary, UpdateMachineInput } from '@modelboard/shared';
import { SvelteSet } from 'svelte/reactivity';
import { errorMessage } from '../ports/errors.ts';
import type { MachineGateway } from '../ports/machines.ts';

/**
 * The other instances this one passes requests through to, and whether each can be reached:
 * from the hub's list, and from every request since.
 */
export class MachinesStore {
  list = $state.raw<readonly MachineSummary[]>([]);
  /** The list has been fetched at least once. */
  loaded = $state(false);
  /** A fetch of the list has finished, whether or not it succeeded. */
  attempted = $state(false);

  /** Why the last removal or change failed. */
  error = $state<string | null>(null);
  /** Machines with a removal or change on its way to the hub. */
  readonly busy = new SvelteSet<MachineId>();

  readonly #gateway: MachineGateway;

  constructor(gateway: MachineGateway) {
    this.#gateway = gateway;
  }

  async load(): Promise<void> {
    try {
      this.list = await this.#gateway.list();
      this.loaded = true;
    } catch (error) {
      console.warn('Machines list failed', error);
    } finally {
      this.attempted = true;
    }
  }

  /** Forgets machine `id` on the hub; it leaves the list only once the hub has done so. */
  async remove(id: MachineId): Promise<boolean> {
    this.error = null;
    this.busy.add(id);
    try {
      await this.#gateway.remove(id);
    } catch (error) {
      this.error = errorMessage(error);
      return false;
    } finally {
      this.busy.delete(id);
    }
    this.list = this.list.filter((m) => m.id !== id);
    return true;
  }

  /** Renames machine `id` on the hub; the list shows the new name only once the hub has taken it. */
  rename(id: MachineId, name: string): Promise<boolean> {
    return this.#update(id, { name });
  }

  /**
   * Lets machine `id`'s agents reach agents here, or stops them; the list shows the change only
   * once the hub has made it.
   */
  setAllowAgents(id: MachineId, allowAgents: boolean): Promise<boolean> {
    return this.#update(id, { allowAgents });
  }

  async #update(id: MachineId, input: UpdateMachineInput): Promise<boolean> {
    this.error = null;
    this.busy.add(id);
    try {
      const { name, allowAgents } = await this.#gateway.update(id, input);
      this.list = this.list.map((m) => (m.id === id ? { ...m, name, allowAgents } : m));
    } catch (error) {
      this.error = errorMessage(error);
      return false;
    } finally {
      this.busy.delete(id);
    }
    return true;
  }

  get(id: MachineId): MachineSummary | null {
    return this.list.find((m) => m.id === id) ?? null;
  }

  /** A request just showed whether the hub can reach `id`. */
  setOnline(id: MachineId, online: boolean): void {
    if (this.get(id)?.online === online) return;
    this.list = this.list.map((m) => (m.id === id ? { ...m, online } : m));
  }
}
