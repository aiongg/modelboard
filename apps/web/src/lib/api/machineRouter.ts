import { machineApiPath, type MachineId } from '@modelboard/shared';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { MachineRoutes } from '../ports/machines.ts';

/** Api paths that start with the id of a thing that lives on one machine. */
const OWNED_PATH = /^\/api\/(?:projects|boards|items|agents|tasks|asks)\/([^/?]+)/;
/**
 * Paths the hub answers for a machine whose data it holds when given `?machine=<id>`: those that
 * read the machine's own disk (history index, Claude accounts, models, folders) and opening a
 * folder there as a project. Every other path of such a machine is the hub's own.
 */
const MACHINE_QUERY_PATH =
  /^\/api\/(?:history(?:\/|\?|$)|claude-accounts(?:\/|\?|$)|models(?:\?|$)|fs\/dirs(?:\?|$)|projects(?:\?|$))/;

const withMachineQuery = (path: string, machine: MachineId): string =>
  `${path}${path.includes('?') ? '&' : '?'}machine=${encodeURIComponent(machine)}`;

/**
 * The one place that maps ids to machines. It holds only ids of other machines, learned from
 * their listings, snapshots and events and from the ids the client sends them, and keeps them
 * in `storage`; every other id is this instance's.
 */
export class MachineRouter implements MachineRoutes {
  readonly #owners = new Map<string, MachineId>();
  readonly #storage: KeyedStorage<MachineId>;
  readonly #listeners = new Set<(machine: MachineId, reachable: boolean) => void>();
  #held = new Set<MachineId>();

  constructor(storage: KeyedStorage<MachineId>) {
    this.#storage = storage;
    for (const [id, machine] of storage.loadAll()) this.#owners.set(id, machine);
  }

  machineOf(id: string): MachineId | null {
    return this.#owners.get(id) ?? null;
  }

  hubHolds(machine: MachineId | null): boolean {
    return machine !== null && this.#held.has(machine);
  }

  /**
   * The machines whose data the hub holds (runner mode). Their ids are forgotten, so writes
   * saved for them, also queued ones, go to the hub under the same ids.
   */
  setHeld(machines: Iterable<MachineId>): void {
    this.#held = new Set(machines);
    if (this.#held.size === 0) return;
    const ids = [...this.#owners].filter(([, m]) => this.#held.has(m)).map(([id]) => id);
    this.assign(null, ids);
  }

  assign(machine: MachineId | null, ids: Iterable<string>): void {
    if (this.hubHolds(machine)) return;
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

  /** The machine a request for `path` is passed through to; `null` when the hub answers it. */
  target(path: string, machine?: MachineId | null): MachineId | null {
    let target = machine ?? null;
    if (machine === undefined) {
      const id = OWNED_PATH.exec(path)?.[1];
      target = id === undefined ? null : this.machineOf(id);
    }
    return this.hubHolds(target) ? null : target;
  }

  path(path: string, machine?: MachineId | null): string {
    if (machine && this.hubHolds(machine)) {
      return MACHINE_QUERY_PATH.test(path) ? withMachineQuery(path, machine) : path;
    }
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
