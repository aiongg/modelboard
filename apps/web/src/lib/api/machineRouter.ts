import { machineApiPath, type MachineId } from '@modelboard/shared';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { MachineRoutes } from '../ports/machines.ts';

/** Api paths that start with the id of a thing that lives on one machine. */
const OWNED_PATH = /^\/api\/(?:projects|boards|items|agents|tasks|asks)\/([^/?]+)/;

/**
 * The one place that maps ids to machines. It holds only ids of other machines, learned from
 * their listings, snapshots and events and from the ids the client sends them, and keeps them
 * in `storage`; every other id is this instance's.
 */
export class MachineRouter implements MachineRoutes {
  readonly #owners = new Map<string, MachineId>();
  readonly #storage: KeyedStorage<MachineId>;
  readonly #listeners = new Set<(machine: MachineId, reachable: boolean) => void>();

  constructor(storage: KeyedStorage<MachineId>) {
    this.#storage = storage;
    for (const [id, machine] of storage.loadAll()) this.#owners.set(id, machine);
  }

  machineOf(id: string): MachineId | null {
    return this.#owners.get(id) ?? null;
  }

  assign(machine: MachineId | null, ids: Iterable<string>): void {
    for (const id of ids) {
      if (this.#owners.get(id) === (machine ?? undefined)) continue;
      if (machine === null) {
        this.#owners.delete(id);
        this.#storage.remove(id);
      } else {
        this.#owners.set(id, machine);
        this.#storage.save(id, machine);
      }
    }
  }

  follow(anchor: string, ids: Iterable<string>): void {
    const machine = this.machineOf(anchor);
    if (machine !== null) this.assign(machine, ids);
  }

  /** The machine a request for `path` goes to. */
  target(path: string, machine?: MachineId | null): MachineId | null {
    if (machine !== undefined) return machine;
    const id = OWNED_PATH.exec(path)?.[1];
    return id === undefined ? null : this.machineOf(id);
  }

  path(path: string, machine?: MachineId | null): string {
    const target = this.target(path, machine);
    return target === null ? path : machineApiPath(target, path);
  }

  onReachable(listener: (machine: MachineId, reachable: boolean) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** A request to `machine` was answered (`true`) or the hub could not reach it (`false`). */
  reached(machine: MachineId, reachable: boolean): void {
    for (const listener of this.#listeners) listener(machine, reachable);
  }
}
