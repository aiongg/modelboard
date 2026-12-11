import type { CreatePairingCodeResponse, MachineSummary } from '@modelboard/shared';
import { errorMessage } from '../ports/errors.ts';
import type { MachineGateway } from '../ports/machines.ts';
import type { MachinesStore } from './machinesStore.svelte.ts';

/** Adding a machine to this board: one pairing code, and the machine that used it. */
export class PairingStore {
  code = $state<CreatePairingCodeResponse | null>(null);
  /** The machine that appeared since the code was made. */
  connected = $state.raw<MachineSummary | null>(null);
  busy = $state(false);
  error = $state<string | null>(null);

  readonly #gateway: MachineGateway;
  readonly #machines: MachinesStore;
  #known = new Set<string>();
  /** Bumped by every start and stop, so a slow answer for an earlier code is dropped. */
  #generation = 0;

  constructor(gateway: MachineGateway, machines: MachinesStore) {
    this.#gateway = gateway;
    this.#machines = machines;
  }

  /** Makes a new code and notes which machines exist, to tell the new one apart. */
  async start(): Promise<void> {
    const generation = ++this.#generation;
    this.code = null;
    this.connected = null;
    this.error = null;
    this.busy = true;
    try {
      await this.#machines.load();
      if (!this.#machines.loaded) throw new Error('Could not read the list of machines.');
      const known = new Set(this.#machines.list.map((m) => m.id));
      const code = await this.#gateway.createPairingCode();
      if (generation !== this.#generation) return;
      this.#known = known;
      this.code = code;
    } catch (error) {
      if (generation === this.#generation) this.error = errorMessage(error);
    } finally {
      if (generation === this.#generation) this.busy = false;
    }
  }

  /** Looks for a machine that was not there when the code was made. */
  async refresh(): Promise<void> {
    if (this.code === null) return;
    const generation = this.#generation;
    await this.#machines.load();
    if (generation !== this.#generation) return;
    const fresh = this.#machines.list.find((m) => !this.#known.has(m.id));
    if (fresh) {
      this.connected = fresh;
      this.code = null;
    }
  }

  stop(): void {
    this.#generation++;
    this.code = null;
    this.connected = null;
    this.error = null;
    this.busy = false;
  }
}
