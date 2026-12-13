import { pushBlocker } from '../core/pushSupport.ts';
import { errorMessage } from '../ports/errors.ts';
import type { PushDevice, PushGateway } from '../ports/pushGateway.ts';

/** Whether this device gets notifications, and turning that on and off. */
export class PushStore {
  /** Why this device cannot get them; null when it can. */
  blocker = $state<string | null>(null);
  /** This device has a subscription the server knows. */
  enabled = $state(false);
  busy = $state(false);
  /** The test notification was sent. */
  tested = $state(false);
  error = $state<string | null>(null);

  readonly #gateway: PushGateway;
  readonly #device: PushDevice;

  constructor(gateway: PushGateway, device: PushDevice) {
    this.#gateway = gateway;
    this.#device = device;
    this.#refreshBlocker();
  }

  #refreshBlocker(): void {
    this.blocker = pushBlocker({
      available: this.#device.available,
      installed: this.#device.installed,
      iosBrowser: this.#device.iosBrowser,
      permission: this.#device.permission(),
    });
  }

  async load(): Promise<void> {
    this.#refreshBlocker();
    if (!this.#device.available) return;
    try {
      this.enabled =
        (await this.#device.current()) !== null && this.#device.permission() === 'granted';
    } catch (error) {
      this.error = errorMessage(error);
    }
  }

  async enable(): Promise<void> {
    await this.#run(async () => {
      const subscription = await this.#device.subscribe(await this.#gateway.publicKey());
      if (subscription) {
        await this.#gateway.subscribe(subscription);
        this.enabled = true;
      }
    });
    this.#refreshBlocker();
  }

  async disable(): Promise<void> {
    await this.#run(async () => {
      const endpoint = await this.#device.unsubscribe();
      if (endpoint) await this.#gateway.unsubscribe(endpoint);
      this.enabled = false;
    });
  }

  async sendTest(): Promise<void> {
    this.tested = false;
    await this.#run(async () => {
      const subscription = await this.#device.current();
      if (!subscription) throw new Error('This device is not subscribed');
      // The server may not know this subscription yet (it lost the row); tell it again.
      await this.#gateway.subscribe(subscription);
      await this.#gateway.sendTest(subscription.endpoint);
      this.tested = true;
    });
  }

  async #run(action: () => Promise<void>): Promise<void> {
    this.busy = true;
    this.error = null;
    try {
      await action();
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.busy = false;
    }
  }
}
