import type { ConnectHubInput, HubLinkStatus } from '@modelboard/shared';
import { errorMessage } from '../ports/errors.ts';
import type { HubLinkGateway } from '../ports/machines.ts';

/** This instance's link to another board, as a machine. */
export class HubLinkStore {
  status = $state.raw<HubLinkStatus | null>(null);
  busy = $state(false);
  /** Why the last load, connect or disconnect failed. */
  error = $state<string | null>(null);

  readonly #gateway: HubLinkGateway;

  constructor(gateway: HubLinkGateway) {
    this.#gateway = gateway;
  }

  async load(): Promise<void> {
    try {
      this.status = await this.#gateway.status();
      this.error = null;
    } catch (error) {
      this.error = errorMessage(error);
    }
  }

  async connect(input: ConnectHubInput): Promise<boolean> {
    return this.#run(async () => {
      this.status = await this.#gateway.connect(input);
    });
  }

  async disconnect(): Promise<boolean> {
    return this.#run(async () => {
      await this.#gateway.disconnect();
      await this.load();
    });
  }

  async #run(action: () => Promise<void>): Promise<boolean> {
    this.busy = true;
    this.error = null;
    try {
      await action();
      return true;
    } catch (error) {
      this.error = errorMessage(error);
      return false;
    } finally {
      this.busy = false;
    }
  }
}
