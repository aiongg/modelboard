import type { AgentId, WorkspaceId } from '@modelboard/shared';
import type { InputDevicePreference } from '../core/wheel.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';

const INPUT_DEVICE_KEY = 'input';
const NAV_PINNED_KEY = 'navPinned';
const LAST_CHAT_KEY = 'lastChat';

/** The chat last opened full screen. */
export interface LastChat {
  readonly workspaceId: WorkspaceId;
  readonly agentId: AgentId;
}

/** A stored device preference; each key holds one kind. */
export type DevicePrefValue = InputDevicePreference | boolean | LastChat;

/** Preferences that belong to this device, not the account. */
export class DevicePrefsStore {
  inputDevice = $state<InputDevicePreference>('auto');
  /** On large screens the navigation stays open as a column. */
  navPinned = $state(false);
  /** Small screens: the chat the Chat tab shows. */
  lastChat = $state<LastChat | null>(null);

  readonly #storage: KeyedStorage<DevicePrefValue>;

  constructor(storage: KeyedStorage<DevicePrefValue>) {
    this.#storage = storage;
    const saved = Object.fromEntries(storage.loadAll());
    const input = saved[INPUT_DEVICE_KEY];
    if (typeof input === 'string') this.inputDevice = input;
    this.navPinned = saved[NAV_PINNED_KEY] === true;
    const last = saved[LAST_CHAT_KEY];
    if (typeof last === 'object') this.lastChat = last;
  }

  setInputDevice(value: InputDevicePreference): void {
    this.inputDevice = value;
    if (value === 'auto') this.#storage.remove(INPUT_DEVICE_KEY);
    else this.#storage.save(INPUT_DEVICE_KEY, value);
  }

  setNavPinned(value: boolean): void {
    this.navPinned = value;
    if (value) this.#storage.save(NAV_PINNED_KEY, true);
    else this.#storage.remove(NAV_PINNED_KEY);
  }

  setLastChat(value: LastChat | null): void {
    if (value?.agentId === this.lastChat?.agentId) return;
    this.lastChat = value;
    if (value) this.#storage.save(LAST_CHAT_KEY, value);
    else this.#storage.remove(LAST_CHAT_KEY);
  }
}
