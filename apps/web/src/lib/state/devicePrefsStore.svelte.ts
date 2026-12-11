import type { InputDevicePreference } from '../core/wheel.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';

const INPUT_DEVICE_KEY = 'input';

/** Preferences that belong to this device, not the account. */
export class DevicePrefsStore {
  inputDevice = $state<InputDevicePreference>('auto');

  readonly #storage: KeyedStorage<InputDevicePreference>;

  constructor(storage: KeyedStorage<InputDevicePreference>) {
    this.#storage = storage;
    const saved = storage.loadAll().find(([key]) => key === INPUT_DEVICE_KEY);
    if (saved) this.inputDevice = saved[1];
  }

  setInputDevice(value: InputDevicePreference): void {
    this.inputDevice = value;
    if (value === 'auto') this.#storage.remove(INPUT_DEVICE_KEY);
    else this.#storage.save(INPUT_DEVICE_KEY, value);
  }
}
