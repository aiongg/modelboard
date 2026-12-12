import type { WorkspaceId } from '@modelboard/shared';
import { needsYou, recentChats, workspaceActivity } from '../lib/core/attention.ts';
import { filterByPath } from '../lib/core/tabs.ts';
import type { Tab } from '../lib/routing/tabs.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { ChatActivityStore } from '../lib/state/chatActivityStore.svelte.ts';
import type { DevicePrefsStore } from '../lib/state/devicePrefsStore.svelte.ts';
import type { LayoutStore } from '../lib/state/layoutStore.svelte.ts';
import type { MachinesStore } from '../lib/state/machinesStore.svelte.ts';
import type { WorkspacesStore } from '../lib/state/workspacesStore.svelte.ts';
import { chatAttention } from './chatAttention.ts';
import {
  chatSnippets,
  chatViews,
  tabViews,
  workspaceChatViews,
  workspaceViews,
} from './navViews.ts';

/** Waits for a pause in typing before searching message text on the server. */
const CHAT_SEARCH_DELAY_MS = 250;

/** How often the navigation's "3 h ago" times refresh while it shows. */
const NAV_CLOCK_MS = 30_000;

export interface ShellNavDeps {
  readonly workspaces: WorkspacesStore;
  readonly machines: MachinesStore;
  readonly agents: AgentsStore;
  readonly chatActivity: ChatActivityStore;
  readonly layout: LayoutStore;
  readonly devicePrefs: DevicePrefsStore;
  /** The shown workspace's board. */
  readonly board: () => BoardStore | null;
  /** Small screens' tab; null on large screens. */
  readonly tab: () => Tab | null;
}

/**
 * The navigation's state and what it lists: the drawer or pinned column, its search, and the
 * views of workspaces and chats that the side navigation, the workspace tabs and the Chats tab
 * show. Construct it while a component initialises: it runs effects.
 */
export class ShellNav {
  drawerOpen = $state(false);
  query = $state('');
  #now = $state(Date.now());
  /** Snippets of the chats whose messages match, by agent id, for one workspace and query. */
  #chatHits = $state<{
    workspaceId: WorkspaceId;
    query: string;
    snippets: ReadonlyMap<string, string | null>;
  } | null>(null);
  readonly #deps: ShellNavDeps;

  // Small screens always get the drawer, whatever this device stored.
  readonly pinned = $derived.by(
    () => !this.#deps.layout.compact && this.#deps.devicePrefs.navPinned,
  );
  readonly shown = $derived(this.pinned || this.drawerOpen);

  readonly attention = $derived.by(() =>
    chatAttention(this.#deps.board(), this.#deps.chatActivity, this.#deps.agents),
  );
  readonly #activity = $derived(workspaceActivity(this.attention));

  readonly tabs = $derived.by(() =>
    tabViews(this.#deps.workspaces, this.#deps.machines, this.#activity),
  );
  readonly activeTab = $derived.by(() =>
    this.tabs.find((t) => t.id === this.#deps.workspaces.activeId),
  );
  readonly workspaces = $derived.by(() =>
    workspaceViews(this.#deps.workspaces, this.#deps.machines, this.#activity),
  );
  readonly filteredWorkspaces = $derived(filterByPath(this.workspaces, this.query));

  readonly chatQuery = $derived(this.query.trim());
  readonly #currentHits = $derived.by(() =>
    this.#chatHits?.workspaceId === this.#deps.board()?.workspaceId &&
    this.#chatHits?.query === this.chatQuery
      ? this.#chatHits.snippets
      : null,
  );
  /** Message matches are still on their way. */
  readonly searchingChats = $derived(this.chatQuery !== '' && this.#currentHits === null);

  readonly chats = $derived.by(() =>
    chatViews(this.#deps.board(), this.chatQuery, this.#currentHits, this.#deps.agents, this.#now),
  );
  readonly needingYou = $derived(needsYou(this.attention));
  /** Chats of every workspace that need the user and match the query, most urgent first. */
  readonly needsYouViews = $derived.by(() =>
    workspaceChatViews(this.needingYou, this.chatQuery, this.#deps.workspaces, this.#now),
  );
  /** While searching on the Chats tab: the shown workspace's closed chats that match. */
  readonly closed = $derived(this.chats.filter((c) => c.closed));
  /** Small screens' Chats tab: the other chats of every workspace, newest first. */
  readonly recent = $derived.by(() =>
    this.#deps.tab() === 'chats'
      ? workspaceChatViews(
          recentChats(this.attention),
          this.chatQuery,
          this.#deps.workspaces,
          this.#now,
        )
      : [],
  );

  constructor(deps: ShellNavDeps) {
    this.#deps = deps;

    $effect(() => {
      if (!this.shown && deps.tab() !== 'chats') return;
      this.#now = Date.now();
      const timer = setInterval(() => {
        this.#now = Date.now();
      }, NAV_CLOCK_MS);
      return () => {
        clearInterval(timer);
      };
    });

    // Titles match locally at once; message matches come from the server after a pause.
    $effect(() => {
      const board = deps.board();
      const query = this.chatQuery;
      if (!board || query === '') return;
      let current = true;
      const timer = setTimeout(() => {
        board.searchClosedChats(query).then(
          (chats) => {
            if (!current) return;
            this.#chatHits = {
              workspaceId: board.workspaceId,
              query,
              snippets: chatSnippets(chats),
            };
          },
          (error: unknown) => {
            console.warn('Chat search failed', error);
            // Title matches still show; stop waiting for message matches.
            if (current) {
              this.#chatHits = {
                workspaceId: board.workspaceId,
                query,
                snippets: chatSnippets([]),
              };
            }
          },
        );
      }, CHAT_SEARCH_DELAY_MS);
      return () => {
        current = false;
        clearTimeout(timer);
      };
    });
  }

  setQuery = (query: string): void => {
    this.query = query;
  };

  /** Closes the drawer and clears its search. */
  close = (): void => {
    this.drawerOpen = false;
    this.query = '';
  };

  /** After a pick in the drawer; the pinned navigation stays. */
  leave = (): void => {
    if (this.pinned) return;
    this.close();
  };

  setPinned = (pinned: boolean): void => {
    this.drawerOpen = false;
    this.#deps.devicePrefs.setNavPinned(pinned);
  };
}
