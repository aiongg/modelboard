import type { AgentId, ProjectId } from '@modelboard/shared';
import type { InputDevicePreference } from '../core/wheel.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { NAV_WIDTH_DEFAULT, RAIL_WIDTH_DEFAULT, type ShellPrefs } from '../core/shellLayout.ts';

const INPUT_DEVICE_KEY = 'input';
const NAV_PINNED_KEY = 'navPinned';
const LAST_CHAT_KEY = 'lastChat';
const NAV_OPEN_KEY = 'navOpen';
const RAIL_OPEN_KEY = 'railOpen';
const NAV_WIDTH_KEY = 'navWidth';
const RAIL_WIDTH_KEY = 'railWidth';
/** Saved as true when the rail opened after the side nav. */
const RAIL_LAST_KEY = 'railLast';

/** The chat last opened full screen. */
export interface LastChat {
  readonly projectId: ProjectId;
  readonly agentId: AgentId;
}

/** A stored device preference; each key holds one kind. */
export type DevicePrefValue = InputDevicePreference | boolean | number | LastChat;

/** Preferences that belong to this device, not the account. */
export class DevicePrefsStore {
  inputDevice = $state<InputDevicePreference>('auto');
  /** On large screens the navigation stays open as a column. */
  navPinned = $state(false);
  /** Small screens: the chat the Chat tab shows. */
  lastChat = $state<LastChat | null>(null);
  /** Large screens: the side nav and context rail, open or not and how wide. */
  shell = $state<ShellPrefs>({
    navOpen: true,
    railOpen: true,
    navWidth: NAV_WIDTH_DEFAULT,
    railWidth: RAIL_WIDTH_DEFAULT,
    lastOpened: 'rail',
  });

  readonly #storage: KeyedStorage<DevicePrefValue>;

  constructor(storage: KeyedStorage<DevicePrefValue>) {
    this.#storage = storage;
    const saved = Object.fromEntries(storage.loadAll());
    const input = saved[INPUT_DEVICE_KEY];
    if (typeof input === 'string') this.inputDevice = input;
    this.navPinned = saved[NAV_PINNED_KEY] === true;
    const last = saved[LAST_CHAT_KEY];
    if (typeof last === 'object') this.lastChat = last;
    const flag = (key: string, fallback: boolean) =>
      typeof saved[key] === 'boolean' ? saved[key] : fallback;
    const width = (key: string, fallback: number) =>
      typeof saved[key] === 'number' ? saved[key] : fallback;
    this.shell = {
      navOpen: flag(NAV_OPEN_KEY, true),
      railOpen: flag(RAIL_OPEN_KEY, true),
      navWidth: width(NAV_WIDTH_KEY, NAV_WIDTH_DEFAULT),
      railWidth: width(RAIL_WIDTH_KEY, RAIL_WIDTH_DEFAULT),
      lastOpened: flag(RAIL_LAST_KEY, true) ? 'rail' : 'nav',
    };
  }

  setShell(prefs: ShellPrefs): void {
    this.shell = prefs;
    this.#storage.save(NAV_OPEN_KEY, prefs.navOpen);
    this.#storage.save(RAIL_OPEN_KEY, prefs.railOpen);
    this.#storage.save(NAV_WIDTH_KEY, prefs.navWidth);
    this.#storage.save(RAIL_WIDTH_KEY, prefs.railWidth);
    this.#storage.save(RAIL_LAST_KEY, prefs.lastOpened === 'rail');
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
