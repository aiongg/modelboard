import { SvelteMap } from 'svelte/reactivity';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import { NAV_WIDTH_DEFAULT, RAIL_WIDTH_DEFAULT, type ShellPrefs } from '../core/shellLayout.ts';

const NAV_PINNED_KEY = 'navPinned';
const NAV_OPEN_KEY = 'navOpen';
const RAIL_OPEN_KEY = 'railOpen';
const NAV_WIDTH_KEY = 'navWidth';
const RAIL_WIDTH_KEY = 'railWidth';
/** Saved as true when the rail opened after the side nav. */
const RAIL_LAST_KEY = 'railLast';
const NAV_OLDER_OPEN_KEY = 'navOlderOpen';

/** Notes whose fold state is remembered, per kind; the least recently changed go first. */
const NOTE_STATES_MAX = 300;
const NOTE_FULL_PREFIX = 'noteFull:';
const NOTE_FOLDED_PREFIX = 'noteFolded:';

/** A stored device preference; each key holds one kind. */
export type DevicePrefValue = boolean | number;

/** Preferences that belong to this device, not the account. */
export class DevicePrefsStore {
  /** On large screens the navigation stays open as a column. */
  navPinned = $state(false);
  /** Large screens: the side nav and context rail, open or not and how wide. */
  shell = $state<ShellPrefs>({
    navOpen: true,
    railOpen: true,
    navWidth: NAV_WIDTH_DEFAULT,
    railWidth: RAIL_WIDTH_DEFAULT,
    lastOpened: 'rail',
  });

  /** The side nav's "Older" fold is open. */
  navOlderOpen = $state(false);

  /** Notes shown in full rather than as a short preview. */
  noteFull = $state<readonly string[]>([]);
  /** Notes folded to their header line. */
  noteFolded = $state<readonly string[]>([]);

  /** Saved id -> time it last changed, oldest first, per prefix. */
  readonly #noteTimes = new SvelteMap<string, SvelteMap<string, number>>();
  readonly #storage: KeyedStorage<DevicePrefValue>;

  constructor(storage: KeyedStorage<DevicePrefValue>) {
    this.#storage = storage;
    const saved = Object.fromEntries(storage.loadAll());
    this.navPinned = saved[NAV_PINNED_KEY] === true;
    this.navOlderOpen = saved[NAV_OLDER_OPEN_KEY] === true;
    const flag = (key: string, fallback: boolean) =>
      typeof saved[key] === 'boolean' ? saved[key] : fallback;
    const width = (key: string, fallback: number) =>
      typeof saved[key] === 'number' ? saved[key] : fallback;
    for (const prefix of [NOTE_FULL_PREFIX, NOTE_FOLDED_PREFIX]) {
      const entries = storage
        .loadAll()
        .flatMap(([key, value]) =>
          key.startsWith(prefix) && typeof value === 'number'
            ? [[key.slice(prefix.length), value] as const]
            : [],
        )
        .sort((a, b) => a[1] - b[1]);
      for (const [id] of entries.slice(0, Math.max(0, entries.length - NOTE_STATES_MAX))) {
        storage.remove(prefix + id);
      }
      this.#noteTimes.set(prefix, new SvelteMap(entries.slice(-NOTE_STATES_MAX)));
    }
    this.noteFull = [...(this.#noteTimes.get(NOTE_FULL_PREFIX)?.keys() ?? [])];
    this.noteFolded = [...(this.#noteTimes.get(NOTE_FOLDED_PREFIX)?.keys() ?? [])];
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

  setNavPinned(value: boolean): void {
    this.navPinned = value;
    if (value) this.#storage.save(NAV_PINNED_KEY, true);
    else this.#storage.remove(NAV_PINNED_KEY);
  }

  setNavOlderOpen(value: boolean): void {
    this.navOlderOpen = value;
    if (value) this.#storage.save(NAV_OLDER_OPEN_KEY, true);
    else this.#storage.remove(NAV_OLDER_OPEN_KEY);
  }

  setNoteFull(id: string, value: boolean): void {
    this.noteFull = this.#setNoteState(NOTE_FULL_PREFIX, id, value);
  }

  setNoteFolded(id: string, value: boolean): void {
    this.noteFolded = this.#setNoteState(NOTE_FOLDED_PREFIX, id, value);
  }

  #setNoteState(prefix: string, id: string, value: boolean): readonly string[] {
    const times = this.#noteTimes.get(prefix) ?? new SvelteMap<string, number>();
    this.#noteTimes.set(prefix, times);
    times.delete(id);
    if (value) {
      times.set(id, Date.now());
      this.#storage.save(prefix + id, Date.now());
      for (const old of [...times.keys()].slice(0, Math.max(0, times.size - NOTE_STATES_MAX))) {
        times.delete(old);
        this.#storage.remove(prefix + old);
      }
    } else {
      this.#storage.remove(prefix + id);
    }
    return [...times.keys()];
  }
}
