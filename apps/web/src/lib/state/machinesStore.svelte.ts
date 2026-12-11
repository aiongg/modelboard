import type { MachineId, MachineSummary } from '@modelboard/shared';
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

  /** Why the last removal or rename failed. */
  error = $state<string | null>(null);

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
    try {
      await this.#gateway.remove(id);
    } catch (error) {
      this.error = errorMessage(error);
      return false;
    }
    this.list = this.list.filter((m) => m.id !== id);
    return true;
  }

  /** Renames machine `id` on the hub; the list shows the new name only once the hub has taken it. */
  async rename(id: MachineId, name: string): Promise<boolean> {
    this.error = null;
    try {
      const renamed = await this.#gateway.rename(id, name);
      this.list = this.list.map((m) => (m.id === id ? { ...m, name: renamed.name } : m));
    } catch (error) {
      this.error = errorMessage(error);
      return false;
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
