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

/** Per-note display states earlier releases saved; removed on load. */
const OLD_NOTE_PREFIXES = ['noteFull:', 'noteFolded:'];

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
      } else if (OLD_NOTE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        storage.remove(key);
      }
    }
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
}
