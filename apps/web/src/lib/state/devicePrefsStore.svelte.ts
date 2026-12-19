import type { ProjectId } from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { NavView } from '../core/projectTree.ts';
import { NAV_WIDTH_DEFAULT, RAIL_WIDTH_DEFAULT, type ShellPrefs } from '../core/shellLayout.ts';

const NAV_PINNED_KEY = 'navPinned';
const NAV_OPEN_KEY = 'navOpen';
const RAIL_OPEN_KEY = 'railOpen';
const NAV_WIDTH_KEY = 'navWidth';
const RAIL_WIDTH_KEY = 'railWidth';
/** Saved as true when the rail opened after the side nav. */
const RAIL_LAST_KEY = 'railLast';
/** The group the side nav shows: `all` or a top-level folder's id. */
const NAV_GROUP_KEY = 'navGroup';
/** The nav's lower list: `folders` or `recent`. */
const NAV_VIEW_KEY = 'navView';
/** Collapsed or expanded, per tree row, under this prefix and the row's key. */
const NAV_NODE_PREFIX = 'navNode:';
/** Ids of projects a chat was started in, newest first, separated by spaces. */
const RECENT_CHAT_PROJECTS_KEY = 'recentChatProjects';
const RECENT_CHAT_PROJECTS_MAX = 50;
/** `navKey`s of tasks and chats made outside the shown group and not opened since, space-separated. */
const FRESH_ITEMS_KEY = 'freshItems';
const FRESH_ITEMS_MAX = 50;

/** Notes whose fold state is remembered, per kind; the least recently changed go first. */
const NOTE_STATES_MAX = 300;
const NOTE_FULL_PREFIX = 'noteFull:';
const NOTE_FOLDED_PREFIX = 'noteFolded:';

/** A stored device preference; each key holds one kind. */
export type DevicePrefValue = boolean | number | string;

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

  /** The group the side nav shows: `all` or a top-level folder's id. */
  navGroup = $state('all');
  /** The nav's lower list: the group's folders, or its recent items. */
  navView = $state<NavView>('folders');
  /** Projects a chat was started in, newest first. */
  recentChatProjects = $state<readonly ProjectId[]>([]);
  /** Tasks and chats marked "New" in the nav until opened, by `navKey`. */
  freshItems = $state<readonly string[]>([]);
  /** Tree rows the owner opened or closed, by row key. */
  readonly #navNodes = new SvelteMap<string, boolean>();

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
    const group = saved[NAV_GROUP_KEY];
    this.navGroup = typeof group === 'string' ? group : 'all';
    this.navView = saved[NAV_VIEW_KEY] === 'recent' ? 'recent' : 'folders';
    const recent = saved[RECENT_CHAT_PROJECTS_KEY];
    this.recentChatProjects =
      typeof recent === 'string' ? (recent.split(' ').filter(Boolean) as ProjectId[]) : [];
    const fresh = saved[FRESH_ITEMS_KEY];
    this.freshItems = typeof fresh === 'string' ? fresh.split(' ').filter(Boolean) : [];
    for (const [key, value] of storage.loadAll()) {
      if (key.startsWith(NAV_NODE_PREFIX) && typeof value === 'boolean') {
        this.#navNodes.set(key.slice(NAV_NODE_PREFIX.length), value);
      }
    }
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

  setNavGroup(group: string): void {
    this.navGroup = group;
    this.#storage.save(NAV_GROUP_KEY, group);
  }

  setNavView(view: NavView): void {
    this.navView = view;
    this.#storage.save(NAV_VIEW_KEY, view);
  }

  /** Whether a tree row is open: as the owner left it, else `fallback`. */
  navNodeOpen(key: string, fallback: boolean): boolean {
    return this.#navNodes.get(key) ?? fallback;
  }

  setNavNodeOpen(key: string, open: boolean): void {
    this.#navNodes.set(key, open);
    this.#storage.save(NAV_NODE_PREFIX + key, open);
  }

  /** Notes that a chat was started in `project`. */
  noteChatStarted(project: ProjectId): void {
    this.recentChatProjects = [
      project,
      ...this.recentChatProjects.filter((id) => id !== project),
    ].slice(0, RECENT_CHAT_PROJECTS_MAX);
    this.#storage.save(RECENT_CHAT_PROJECTS_KEY, this.recentChatProjects.join(' '));
  }

  /** Marks a task or chat "New" until `clearFresh`. */
  markFresh(key: string): void {
    this.#saveFresh([...this.freshItems.filter((k) => k !== key), key].slice(-FRESH_ITEMS_MAX));
  }

  clearFresh(key: string): void {
    if (this.freshItems.includes(key)) this.#saveFresh(this.freshItems.filter((k) => k !== key));
  }

  #saveFresh(keys: readonly string[]): void {
    this.freshItems = keys;
    if (keys.length === 0) this.#storage.remove(FRESH_ITEMS_KEY);
    else this.#storage.save(FRESH_ITEMS_KEY, keys.join(' '));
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
