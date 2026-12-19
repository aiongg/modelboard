import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { ProjectId } from '@modelboard/shared';
import type { GroupOptionView, NavItemView, NavTreeView } from '../components/types.ts';
import { splitIdlePins } from '../lib/core/idlePins.ts';
import {
  groupOrAll,
  projectTree,
  projectsOfGroup,
  recentList,
  type NavGroup,
  type NavView,
  type RecentList,
} from '../lib/core/projectTree.ts';
import type { DevicePrefsStore } from '../lib/state/devicePrefsStore.svelte.ts';
import type { ProjectFoldersStore } from '../lib/state/projectFoldersStore.svelte.ts';
import { newChatProject } from './newChat.ts';
import type { Listed, TaskNavViews } from './taskNavViews.ts';

/** Where the idle pins' fold keeps whether it is open; it starts closed. */
const IDLE_PINS_KEY = 'pins:idle';

/** Row keys that start open: folders. Projects and the quiet row start closed. */
const startsOpen = (key: string): boolean => key.startsWith('f:');

/**
 * What the side nav shows under the search field, for both shells: the pinned rows, the group
 * switcher, and the shown group's tree or Recent list, over the owner's folders and the open tasks and chats.
 */
export class HomeNav {
  readonly #views: TaskNavViews;
  readonly #folders: ProjectFoldersStore;
  readonly #prefs: DevicePrefsStore;
  readonly #listed: () => readonly Listed[];
  readonly #now: () => number;

  /** The shown group: the saved one, or All when its folder is gone. */
  readonly group: NavGroup = $derived.by(() =>
    groupOrAll(this.#folders.view, this.#prefs.navGroup),
  );
  readonly groups: readonly GroupOptionView[] = $derived.by(() =>
    this.#folders.view.groups.flatMap((g): GroupOptionView[] =>
      g.kind === 'folder' ? [{ id: g.id, name: g.name }] : [],
    ),
  );
  /** Open items by project: the ones marked "New" first. */
  readonly #byProject = $derived.by(() => {
    const fresh = new SvelteSet(this.#prefs.freshItems);
    const byProject = new SvelteMap<ProjectId, NavItemView[]>();
    for (const [id, items] of this.#views.itemsByProject(this.#listed())) {
      const marked = items.map((i) => (fresh.has(i.id) ? { ...i, isNew: true } : i));
      byProject.set(id, [...marked.filter((i) => i.isNew), ...marked.filter((i) => !i.isNew)]);
    }
    return byProject;
  });
  readonly #pins = $derived.by(() =>
    splitIdlePins(
      this.#views.pinned(this.#listed()),
      (item) => this.#views.pinnedAtOf(item.ref),
      this.#now(),
    ),
  );
  /** The pinned rows in board order, without the idle ones. */
  readonly pinned: readonly NavItemView[] = $derived(this.#pins.active);
  /** Pins with no recent activity (`isIdlePin`), in board order: folded after the others. */
  readonly idlePins: readonly NavItemView[] = $derived(this.#pins.idle);
  readonly tree: readonly NavTreeView[] = $derived.by(() =>
    this.#views.treeView(
      projectTree(this.#folders.view, this.group, (id) =>
        this.#views.workOf(this.#byProject.get(id)),
      ),
      this.#byProject,
      this.#now(),
    ),
  );
  /** The projects of the shown group, in tree order. */
  readonly groupProjects: readonly ProjectId[] = $derived.by(() =>
    projectsOfGroup(this.#folders.view, this.group),
  );
  /** The Recent view's rows: the shown group's open items that are not pinned. */
  readonly recent: RecentList<NavItemView> = $derived.by(() =>
    recentList(this.groupProjects, this.#byProject, this.#now()),
  );

  /** Folders or Recent, as last picked on this device. */
  get view(): NavView {
    return this.#prefs.navView;
  }

  constructor(
    views: TaskNavViews,
    folders: ProjectFoldersStore,
    prefs: DevicePrefsStore,
    listed: () => readonly Listed[],
    /** The time, in ms, that decides which items are recent; read reactively. */
    now: () => number,
  ) {
    this.#views = views;
    this.#folders = folders;
    this.#prefs = prefs;
    this.#listed = listed;
    this.#now = now;
  }

  isOpen = (key: string): boolean => this.#prefs.navNodeOpen(key, startsOpen(key));

  setOpen = (key: string, open: boolean): void => {
    this.#prefs.setNavNodeOpen(key, open);
  };

  get idleOpen(): boolean {
    return this.#prefs.navNodeOpen(IDLE_PINS_KEY, false);
  }

  setIdleOpen = (open: boolean): void => {
    this.#prefs.setNavNodeOpen(IDLE_PINS_KEY, open);
  };

  setView = (view: NavView): void => {
    this.#prefs.setNavView(view);
  };

  setGroup = (id: string): void => {
    this.#prefs.setNavGroup(id);
  };

  /** The owner opened an item from the list: it is no longer "New". */
  opened = (key: string): void => {
    this.#prefs.clearFresh(key);
  };

  /** The project the top "+" starts a chat in, given the one on screen. */
  newChatProject(onScreen: ProjectId | null): ProjectId | null {
    return newChatProject(onScreen, this.#prefs.recentChatProjects, this.groupProjects);
  }
}
