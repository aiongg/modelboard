<script lang="ts">
  import FolderTree from '@lucide/svelte/icons/folder-tree';
  import ChartColumn from '@lucide/svelte/icons/chart-column';
  import HistoryIcon from '@lucide/svelte/icons/history';
  import LayoutDashboard from '@lucide/svelte/icons/layout-dashboard';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Menu from '@lucide/svelte/icons/menu';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import MessagesSquare from '@lucide/svelte/icons/messages-square';
  import Search from '@lucide/svelte/icons/search';
  import Settings from '@lucide/svelte/icons/settings';
  import {
    centredRect,
    chatActivityAt,
    titleMatches,
    type Agent,
    type AgentId,
    type WorkspaceId,
  } from '@modelboard/shared';
  import { flushSync, untrack } from 'svelte';
  import Button from '../components/atoms/Button.svelte';
  import Icon from '../components/atoms/Icon.svelte';
  import IconButton from '../components/atoms/IconButton.svelte';
  import Panel from '../components/atoms/Panel.svelte';
  import ChatsScreen from '../components/organisms/ChatsScreen.svelte';
  import FolderPicker from '../components/organisms/FolderPicker.svelte';
  import NoChatScreen from '../components/organisms/NoChatScreen.svelte';
  import SideNav from '../components/organisms/SideNav.svelte';
  import TabBar from '../components/organisms/TabBar.svelte';
  import WorkspaceSwitcher from '../components/organisms/WorkspaceSwitcher.svelte';
  import WorkspaceTabs from '../components/organisms/WorkspaceTabs.svelte';
  import AppShell from '../components/templates/AppShell.svelte';
  import type {
    ChatView,
    IconComponent,
    MachineChoice,
    TabView,
    WorkspaceChatView,
    WorkspaceView,
  } from '../components/types.ts';
  import {
    focusActiveField,
    isActivatable,
    isEditableTarget,
    isMacPlatform,
    isOverlayOpen,
    leaveField,
  } from '../lib/actions/keyboard.ts';
  import {
    matchShortcut,
    resolveBindings,
    shortcutLabel,
    tabNumber,
    type ShortcutId,
  } from '../lib/core/shortcuts.ts';
  import { agentActivity, newsEndedAt, type AgentActivity } from '../lib/core/agentStatus.ts';
  import {
    needsYou,
    recentChats,
    workspaceActivity,
    type ChatAttention,
  } from '../lib/core/attention.ts';
  import { baseName, byRecent, filterByPath, tabAfterClose } from '../lib/core/tabs.ts';
  import { retentionWarnings as retentionWarningsFor } from '../lib/core/retention.ts';
  import { formatElapsed } from '../lib/core/usage.ts';
  import {
    agentPath,
    chatsPath,
    historyPath,
    usagePath,
    isOverlayRoute,
    parseRoute,
    routePath,
    routeWorkspaceId,
    settingsPath,
    workspacePath,
    type SettingsSection,
  } from '../lib/routing/routes.ts';
  import { routeTab, TABS, tabPath, type Tab } from '../lib/routing/tabs.ts';
  import {
    getAuthStore,
    getAgentsStore,
    getBoardStores,
    getChatActivityStore,
    getDevicePrefsStore,
    getHistoryStore,
    getLayoutStore,
    getMachinesStore,
    getRouter,
    getSettingsStore,
    getViewportStore,
    getWorkspacesStore,
  } from '../lib/state/context.ts';
  import AgentPage from './AgentPage.svelte';
  import type { BoardCommands } from './boardCommands.ts';
  import EmptyPage from './EmptyPage.svelte';
  import { backFromChat, backToBoard, type ItemRoute } from './itemRoutes.ts';
  import DiffPage from './DiffPage.svelte';
  import GithubPage from './GithubPage.svelte';
  import FilesPage from './FilesPage.svelte';
  import FilePage from './FilePage.svelte';
  import HistoryReaderPage from './HistoryReaderPage.svelte';
  import HistorySearchPage from './HistorySearchPage.svelte';
  import UsagePage from './UsagePage.svelte';
  import type { ContinueRequest } from './historyViews.ts';
  import NotePage from './NotePage.svelte';
  import OmniSearchPage from './OmniSearchPage.svelte';
  import SettingsPage from './SettingsPage.svelte';
  import WorkspacePage from './WorkspacePage.svelte';
  import { workspaceMachine } from './workspaceMachine.ts';

  const auth = getAuthStore();
  const workspaces = getWorkspacesStore();
  const machines = getMachinesStore();
  const settings = getSettingsStore();
  const retentionWarnings = $derived([
    ...retentionWarningsFor(settings.retention, settings.accounts),
    ...machines.list.flatMap((m) => {
      const machine = settings.of(m.id);
      return retentionWarningsFor(machine.retention, machine.accounts, m.name);
    }),
  ]);
  const layout = getLayoutStore();
  const router = getRouter();
  const boards = getBoardStores();
  const camera = getViewportStore();
  const agents = getAgentsStore();
  const chatActivity = getChatActivityStore();
  const devicePrefs = getDevicePrefsStore();

  /** Waits for a pause in typing before searching message text on the server. */
  const CHAT_SEARCH_DELAY_MS = 250;

  /** How often the navigation's "3 h ago" times refresh while it shows. */
  const NAV_CLOCK_MS = 30_000;

  let drawerOpen = $state(false);
  let pickerOpen = $state(false);
  // Small screens always get the drawer, whatever this device stored.
  const navPinned = $derived(!layout.compact && devicePrefs.navPinned);
  const navShown = $derived(navPinned || drawerOpen);
  let now = $state(Date.now());

  $effect(() => {
    if (!navShown && tab !== 'chats') return;
    now = Date.now();
    const timer = setInterval(() => {
      now = Date.now();
    }, NAV_CLOCK_MS);
    return () => {
      clearInterval(timer);
    };
  });

  // The route decides the active tab: a closed workspace in the URL reopens as a tab, an
  // unknown one goes home once every machine has listed its workspaces, and a route naming none (home, settings) takes the most recent tab
  // when any is open.
  $effect(() => {
    if (workspaces.loadState.kind !== 'ready') return;
    showRoute();
  });

  /**
   * Shows the route, following redirects at once: Svelte does not reliably re-run an effect for
   * state the effect set itself, so a redirect left to the next run could leave no tab active.
   */
  function showRoute() {
    const route = router.route;
    if (route.kind === 'not_found') {
      router.navigate('/', { replace: true });
      showRoute();
      return;
    }
    // The tabs are small screens'; large ones show the board, with the navigation beside it.
    if (
      (route.kind === 'chats' || route.kind === 'chat' || route.kind === 'files') &&
      !layout.compact
    ) {
      const shown = route.workspaceId;
      router.navigate(shown ? workspacePath(shown) : '/', { replace: true });
      showRoute();
      return;
    }
    // History and usage name no workspace; the board beneath stays, or the most recent one shows.
    if (route.kind === 'history' || route.kind === 'historyReader' || route.kind === 'usage') {
      const shown =
        workspaces.activeId === null ? undefined : workspaces.all.get(workspaces.activeId);
      if (!shown?.open) workspaces.activeId = byRecent(workspaces.tabs)[0]?.id ?? null;
      return;
    }
    const last = devicePrefs.lastChat;
    if (route.kind === 'chat' && last) {
      router.navigate(agentPath(last.workspaceId, last.agentId), { replace: true });
      showRoute();
      return;
    }
    const workspaceId = routeWorkspaceId(route);
    if (workspaceId === null) {
      const latest = byRecent(workspaces.tabs)[0];
      if (latest) {
        // Phones open on Chats: what needs the user comes first there.
        const path =
          route.kind === 'settings' ||
          route.kind === 'chats' ||
          route.kind === 'chat' ||
          route.kind === 'files'
            ? routePath({ ...route, workspaceId: latest.id })
            : layout.compact && route.kind === 'home'
              ? chatsPath(latest.id)
              : workspacePath(latest.id);
        router.navigate(path, { replace: true });
        showRoute();
      } else workspaces.activeId = null;
      return;
    }
    const workspace = workspaces.all.get(workspaceId);
    if (!workspace) {
      // It may be on a machine that has not listed its workspaces yet.
      if (!workspaces.settled) return;
      if (last?.workspaceId === workspaceId) {
        untrack(() => {
          devicePrefs.setLastChat(null);
        });
      }
      router.navigate('/', { replace: true });
      showRoute();
      return;
    }
    if (!workspace.open) {
      untrack(() => {
        workspaces.reopen(workspace.id);
      });
    }
    workspaces.activeId = workspace.id;
  }

  const activeBoard = $derived(workspaces.activeId ? boards.get(workspaces.activeId) : null);

  /**
   * Every workspace's chats as this device judges them: the shown workspace's from its live
   * stores once its stream is open and its board loaded, so a read reply or an answered request
   * counts at once; the others from the server's feed, by status alone, since their cached
   * transcripts no longer update.
   */
  const chatAttention = $derived.by<ChatAttention[]>(() => {
    const attention = (
      chat: Pick<
        Agent,
        | 'id'
        | 'workspaceId'
        | 'title'
        | 'status'
        | 'turnStartedAt'
        | 'lastActivityAt'
        | 'handoff'
        | 'createdAt'
      >,
      closed: boolean,
      activity: AgentActivity,
    ): ChatAttention => ({
      id: chat.id,
      workspaceId: chat.workspaceId,
      title: chat.title,
      activity,
      status: chat.status,
      turnStartedAt: chat.turnStartedAt,
      activityAt: chatActivityAt(chat),
      closed,
    });
    const live = activeBoard?.live ? activeBoard : null;
    const shown = live
      ? live.chats.map(({ agent, closed }) => attention(agent, closed, agents.activity(agent)))
      : [];
    const others = chatActivity.chats
      .filter((c) => c.workspaceId !== live?.workspaceId)
      .map((c) =>
        attention(
          c,
          c.closed,
          agentActivity({
            status: c.status,
            lastActivityAt: newsEndedAt(c),
            seenAt: agents.seenAt(c.id),
            pendingPermission: false,
          }),
        ),
      );
    return [...shown, ...others];
  });
  const activityByWorkspace = $derived(workspaceActivity(chatAttention));

  const tabViews = $derived<WorkspaceView[]>(
    workspaces.tabs.map((w) => ({
      id: w.id,
      label: workspaces.label(w),
      path: workspaces.pathOf(w),
      open: true,
      current: w.id === workspaces.activeId,
      href: workspacePath(w.id),
      activity: activityByWorkspace.get(w.id) ?? 'idle',
      ...workspaceMachine(workspaces, machines, w),
    })),
  );

  let navQuery = $state('');

  /** Open workspaces first, then the rest; each by recent use. */
  const workspaceViews = $derived<WorkspaceView[]>(
    workspaces.recent
      .filter((w) => w.open)
      .concat(workspaces.recent.filter((w) => !w.open))
      .map((w) => ({
        id: w.id,
        label: baseName(w.path),
        path: workspaces.pathOf(w),
        open: w.open,
        current: w.id === workspaces.activeId,
        href: workspacePath(w.id),
        activity: activityByWorkspace.get(w.id) ?? 'idle',
        ...workspaceMachine(workspaces, machines, w),
      })),
  );
  const navWorkspaceViews = $derived(filterByPath(workspaceViews, navQuery));

  const chatQuery = $derived(navQuery.trim());
  /** Snippets of the chats whose messages match, by agent id, for one workspace and query. */
  let chatHits = $state<{
    workspaceId: WorkspaceId;
    query: string;
    snippets: ReadonlyMap<string, string | null>;
  } | null>(null);
  const currentHits = $derived(
    chatHits?.workspaceId === activeBoard?.workspaceId && chatHits?.query === chatQuery
      ? chatHits.snippets
      : null,
  );

  // Titles match locally at once; message matches come from the server after a pause.
  $effect(() => {
    const board = activeBoard;
    const query = chatQuery;
    if (!board || query === '') return;
    let current = true;
    const timer = setTimeout(() => {
      board.searchClosedChats(query).then(
        (chats) => {
          if (!current) return;
          chatHits = {
            workspaceId: board.workspaceId,
            query,
            snippets: new Map(chats.map((c) => [c.agent.id, c.snippet])),
          };
        },
        (error: unknown) => {
          console.warn('Chat search failed', error);
          // Title matches still show; stop waiting for message matches.
          if (current) chatHits = { workspaceId: board.workspaceId, query, snippets: new Map() };
        },
      );
    }, CHAT_SEARCH_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  });

  /**
   * The shown workspace's open chats, or while searching every chat that matches, newest
   * activity first.
   */
  const chatViews = $derived.by<ChatView[]>(() => {
    const board = activeBoard;
    if (!board) return [];
    const searching = chatQuery.trim() !== '';
    return board.chats.flatMap(({ agent, closed }) => {
      if (closed && !searching) return [];
      const hit = currentHits?.has(agent.id) === true;
      if (!hit && !titleMatches(agent.title, chatQuery)) return [];
      return [
        {
          id: agent.id,
          title: agent.title,
          elapsed: formatElapsed(now - Date.parse(chatActivityAt(agent))),
          snippet: currentHits?.get(agent.id) ?? null,
          activity: agents.activity(agent),
          status: agent.status,
          turnStartedAt: agent.turnStartedAt,
          closed,
        },
      ];
    });
  });

  /** The chats among `chats` whose titles match the query, as the navigation lists them. */
  function workspaceChatViews(chats: readonly ChatAttention[]): WorkspaceChatView[] {
    return chats.flatMap((chat) => {
      if (!titleMatches(chat.title, chatQuery)) return [];
      const workspace = workspaces.all.get(chat.workspaceId);
      return [
        {
          id: chat.id,
          workspaceId: chat.workspaceId,
          title: chat.title,
          workspace: workspace ? baseName(workspace.path) : '',
          elapsed: formatElapsed(now - Date.parse(chat.activityAt)),
          activity: chat.activity,
          status: chat.status,
          turnStartedAt: chat.turnStartedAt,
          closed: chat.closed,
        },
      ];
    });
  }

  const needingYou = $derived(needsYou(chatAttention));
  /** Chats of every workspace that need the user and match the query, most urgent first. */
  const needsYouViews = $derived(workspaceChatViews(needingYou));
  /** While searching on the Chats tab: the shown workspace's closed chats that match. */
  const closedViews = $derived(chatViews.filter((c) => c.closed));

  /** After a pick in the drawer; the pinned navigation stays. */
  function leaveNav() {
    if (navPinned) return;
    drawerOpen = false;
    navQuery = '';
  }

  /**
   * Goes to the chat: large screens pan to its window, small ones open it. A closed chat's
   * window comes back in view first.
   */
  function openChat(id: string) {
    const board = activeBoard;
    if (!board) return;
    leaveNav();
    const agentId = id as AgentId;
    board.reopenAgent(agentId, centredRect(camera.worldCentre, board.newWindowSize('agent')));
    router.navigate(agentPath(board.workspaceId, agentId));
  }

  /** Goes to a chat of any workspace, in its own workspace. */
  function openWorkspaceChat(chat: WorkspaceChatView) {
    if (chat.workspaceId === activeBoard?.workspaceId) {
      openChat(chat.id);
      return;
    }
    leaveNav();
    router.navigate(agentPath(chat.workspaceId as WorkspaceId, chat.id as AgentId));
  }

  const activeTab = $derived(tabViews.find((t) => t.id === workspaces.activeId));
  // Settings and history lie over the page they were opened from, which stays as it was.
  const pageRoute = $derived(
    isOverlayRoute(router.route) && router.under !== null ? parseRoute(router.under) : router.route,
  );
  const itemRoute = $derived<ItemRoute | null>(
    pageRoute.kind === 'agent' ||
      pageRoute.kind === 'note' ||
      pageRoute.kind === 'github' ||
      pageRoute.kind === 'file' ||
      pageRoute.kind === 'diff'
      ? pageRoute
      : null,
  );
  // Large screens focus the item's window on the board; small ones open it full screen.
  const focusRoute = $derived(layout.compact ? null : itemRoute);
  const fullscreen = $derived(
    layout.compact && itemRoute?.workspaceId === workspaces.activeId ? itemRoute : null,
  );

  /** Small screens' tab; null on large screens, which have none. */
  const tab = $derived<Tab | null>(layout.compact ? routeTab(pageRoute) : null);

  /** Small screens' Chats tab: the other chats of every workspace, newest first. */
  const recentViews = $derived(
    tab === 'chats' ? workspaceChatViews(recentChats(chatAttention)) : [],
  );

  // The Chat tab comes back to the chat last open full screen, also after a reload.
  $effect(() => {
    const shown = fullscreen;
    if (shown?.kind !== 'agent') return;
    untrack(() => {
      devicePrefs.setLastChat({ workspaceId: shown.workspaceId, agentId: shown.agentId });
    });
  });

  const TAB_LOOKS: Record<Tab, { readonly label: string; readonly icon: IconComponent }> = {
    chats: { label: 'Chats', icon: MessagesSquare },
    chat: { label: 'Chat', icon: MessageSquare },
    files: { label: 'Files', icon: FolderTree },
    board: { label: 'Board', icon: LayoutDashboard },
  };

  const barTabs = $derived<TabView[]>(
    TABS.map((id) => ({
      id,
      ...TAB_LOOKS[id],
      current: id === tab,
      badge: id === 'chats' ? needingYou.length : 0,
      badgeLabel: 'need you',
    })),
  );

  function selectTab(id: string) {
    const target = TABS.find((t) => t === id);
    if (!target) return;
    router.navigate(tabPath(target, workspaces.activeId, devicePrefs.lastChat));
  }

  function selectWorkspace(id: string) {
    router.navigate(workspacePath(id as WorkspaceId));
  }

  function closeTab(id: string) {
    const closing = id as WorkspaceId;
    const wasActive = closing === workspaces.activeId;
    if (devicePrefs.lastChat?.workspaceId === closing) devicePrefs.setLastChat(null);
    const next = tabAfterClose(workspaces.tabs, closing);
    workspaces.close(closing);
    if (wasActive) router.navigate(next ? workspacePath(next) : '/');
  }

  /** The computer the folder picker opens on: '' is this instance. */
  let pickerMachine = $state('');
  const pickerMachineId = $derived(pickerMachine === '' ? null : pickerMachine);
  const machineChoices = $derived<MachineChoice[]>(
    machines.list.length === 0
      ? []
      : [
          { id: '', name: 'This server', online: true },
          ...machines.list.map((m) => ({ id: m.id, name: m.name, online: m.online })),
        ],
  );

  async function openFolder(path: string) {
    const workspace = await workspaces.openPath(path, pickerMachineId);
    pickerOpen = false;
    router.navigate(workspacePath(workspace.id));
  }

  function openSettings(section: SettingsSection | null = null) {
    leaveNav();
    router.navigate(settingsPath(workspaces.activeId, section));
  }

  const history = getHistoryStore();

  /** Opens history search, with `query` in its box when given. */
  function openHistory(query?: string) {
    leaveNav();
    if (query !== undefined) history.set({ query });
    router.navigate(historyPath());
  }

  function openUsage() {
    leaveNav();
    router.navigate(usagePath());
  }

  /** Leaves history or usage for the page beneath. */
  function closeOverlay() {
    router.dismiss(workspaces.activeId ? workspacePath(workspaces.activeId) : '/');
  }

  /** A chat to start once its workspace's board shows: continuing from an earlier conversation. */
  let pendingChat = $state.raw<{
    workspaceId: WorkspaceId;
    text: string;
    files: readonly File[];
  } | null>(null);

  async function continueChat({ machine, folder, text, file }: ContinueRequest) {
    const workspace = await workspaces.openPath(folder, machine);
    pendingChat = { workspaceId: workspace.id, text, files: [file] };
    router.navigate(workspacePath(workspace.id));
  }

  $effect(() => {
    const pending = pendingChat;
    const commands = boardCommands;
    if (pending === null || commands === null || workspaces.activeId !== pending.workspaceId) {
      return;
    }
    if (boards.get(pending.workspaceId).loadState.kind !== 'ready') return;
    untrack(() => {
      pendingChat = null;
      commands.newChat(pending.text, pending.files);
    });
  });

  function setNavPinned(pinned: boolean) {
    drawerOpen = false;
    devicePrefs.setNavPinned(pinned);
  }

  /** Opens the folder picker on the shown workspace's computer. */
  function showPicker() {
    const shown = workspaces.activeId ? workspaces.machineOf(workspaces.activeId) : null;
    pickerMachine = shown ?? '';
    pickerOpen = true;
  }

  const mac = isMacPlatform();
  const bindings = resolveBindings();
  const searchKeys = shortcutLabel(bindings, 'omniSearch', mac);

  /** The shown board's commands, while its page is mounted. */
  let boardCommands = $state.raw<BoardCommands | null>(null);

  /** Starts a chat in the shown workspace, opened full screen with the composer focused. */
  const newChat = $derived(
    boardCommands
      ? () => {
          leaveNav();
          boardCommands?.newChat('');
        }
      : undefined,
  );

  let omniOpen = $state(false);
  let omniQuery = $state('');

  function openOmni(initialQuery: string) {
    omniQuery = initialQuery;
    omniOpen = true;
    // Show it and focus its input inside this input event, so phones open the keyboard.
    flushSync();
  }

  /** Runs a board command; false when no board is on screen or the command did nothing. */
  function onBoard(run: (commands: BoardCommands) => boolean): boolean {
    if (!boardCommands || fullscreen || (tab !== null && tab !== 'board')) return false;
    return run(boardCommands);
  }

  /**
   * Escape: out of a text field, else out of the item shown full screen, else back from a zoom
   * to a window.
   */
  function escapeKey(target: EventTarget | null): boolean {
    if (target instanceof HTMLElement && isEditableTarget(target)) {
      leaveField(target);
      return true;
    }
    if (fullscreen) {
      if (fullscreen.kind === 'agent') backFromChat(router, fullscreen.workspaceId);
      else backToBoard(router, fullscreen.workspaceId);
      return true;
    }
    return onBoard((board) => board.returnFromZoom());
  }

  /** True when the shortcut did something, so the key's default action is dropped. */
  function runShortcut(id: ShortcutId, target: EventTarget | null): boolean {
    const tab = tabNumber(id);
    if (tab !== null) {
      const workspace = workspaces.tabs[tab - 1];
      if (workspace) selectWorkspace(workspace.id);
      return workspace !== undefined;
    }
    switch (id) {
      case 'omniSearch':
      case 'omniSearchSlash':
        openOmni('');
        return true;
      case 'goToFile':
        openOmni('/');
        return true;
      case 'newAgent':
        return onBoard((board) => {
          board.newAgent();
          return true;
        });
      case 'newNote':
        return onBoard((board) => {
          board.newNote();
          return true;
        });
      case 'newFile':
        return onBoard((board) => {
          board.newFile();
          return true;
        });
      case 'newDiff':
        return onBoard((board) => {
          board.newDiff();
          return true;
        });
      case 'previousWindow':
      case 'nextWindow':
        return onBoard((board) => {
          board.stepWindow(id === 'nextWindow' ? 1 : -1);
          return true;
        });
      case 'zoomToWindow':
        return onBoard((board) => board.zoomToWindow());
      case 'undo':
        return onBoard((board) => board.undo());
      case 'focusField':
        return !isActivatable(target) && focusActiveField();
      case 'escape':
        return escapeKey(target);
      default:
        return false;
    }
  }

  function onKeydown(event: KeyboardEvent) {
    // Taken by the focused control (a list, an editor), or a dialog, popover, menu, the
    // settings screen or history has the keys.
    if (event.defaultPrevented || isOverlayOpen() || isOverlayRoute(router.route)) return;
    const typing = isEditableTarget(event.target);
    const id = matchShortcut(event, { typing, mac }, bindings);
    if (id !== null && runShortcut(id, event.target)) event.preventDefault();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<svelte:head>
  <title>{activeTab ? `${activeTab.label} · Modelboard` : 'Modelboard'}</title>
</svelte:head>

{#snippet sideNav(pinned: boolean)}
  <SideNav
    {pinned}
    open={drawerOpen}
    onClose={() => {
      drawerOpen = false;
      navQuery = '';
    }}
    onPinnedChange={setNavPinned}
    query={navQuery}
    onQuery={(query: string) => {
      navQuery = query;
    }}
    needsYou={needsYouViews}
    onSelectNeedsYou={openWorkspaceChat}
    chatsWorkspace={activeTab?.label ?? null}
    chats={chatViews}
    searchingChats={chatQuery !== '' && currentHits === null}
    workspaces={navWorkspaceViews}
    onSelectChat={openChat}
    onSelectWorkspace={(id: string) => {
      leaveNav();
      selectWorkspace(id);
    }}
    onOpenFolder={() => {
      leaveNav();
      showPicker();
    }}
  >
    {#snippet footer()}
      <Button
        onclick={() => {
          openHistory();
        }}
      >
        <Icon icon={HistoryIcon} size={16} />
        History
      </Button>
      <Button
        onclick={() => {
          openUsage();
        }}
      >
        <Icon icon={ChartColumn} size={16} />
        Usage
      </Button>
      <Button
        onclick={() => {
          openSettings();
        }}
      >
        <Icon icon={Settings} size={16} />
        Settings
        {#if retentionWarnings.length > 0}
          <span class="warning-dot" title="Claude Code deletes chat history early"></span>
        {/if}
      </Button>
      <Button
        onclick={() => {
          leaveNav();
          void auth.logout();
        }}
      >
        <Icon icon={LogOut} size={16} />
        Log out
      </Button>
    {/snippet}
  </SideNav>
{/snippet}

{#snippet navColumn()}
  {@render sideNav(true)}
{/snippet}

{#snippet startButtons()}
  {#if !navPinned}
    <IconButton
      icon={Menu}
      label="Menu"
      size="sm"
      dot={retentionWarnings.length > 0}
      onclick={() => {
        drawerOpen = true;
      }}
    />
  {/if}
  {@render searchButton('sm')}
{/snippet}

{#snippet searchButton(size: 'sm' | 'md')}
  <IconButton
    icon={Search}
    label="Search"
    {size}
    title={searchKeys ? `Search (${searchKeys.text})` : 'Search'}
    aria-keyshortcuts={searchKeys?.aria}
    onclick={() => {
      openOmni('');
    }}
  />
{/snippet}

{#snippet compactEnd()}
  {@render searchButton('md')}
{/snippet}

{#snippet chatsScreen()}
  <ChatsScreen
    query={navQuery}
    onQuery={(query: string) => {
      navQuery = query;
    }}
    needsYou={needsYouViews}
    recent={recentViews}
    onSelectChat={openWorkspaceChat}
    closedWorkspace={activeTab?.label ?? null}
    closed={closedViews}
    onSelectClosed={openChat}
    searchingChats={chatQuery !== '' && currentHits === null}
    workspaces={navWorkspaceViews}
    onSelectWorkspace={(id: string) => {
      leaveNav();
      selectWorkspace(id);
    }}
    {switcher}
    onNewChat={newChat}
    onSettings={() => {
      openSettings();
    }}
    onHistory={() => {
      openHistory();
    }}
    onUsage={() => {
      openUsage();
    }}
    settingsWarning={retentionWarnings.length > 0}
    onLogOut={() => {
      leaveNav();
      void auth.logout();
    }}
  />
{/snippet}

{#snippet noChatScreen()}
  <NoChatScreen
    onChats={() => {
      selectTab('chats');
    }}
  />
{/snippet}

{#snippet switcher()}
  <WorkspaceSwitcher
    current={activeTab ?? null}
    workspaces={workspaceViews}
    onSelect={selectWorkspace}
    onClose={closeTab}
    onOpenFolder={showPicker}
  />
{/snippet}

{#snippet filesScreen()}
  {#if workspaces.activeId}
    {#key workspaces.activeId}
      <FilesPage workspaceId={workspaces.activeId} header={switcher} />
    {/key}
  {/if}
{/snippet}

{#snippet tabBar()}
  <TabBar tabs={barTabs} onSelect={selectTab} />
{/snippet}

{#snippet shellTabBar()}
  <TabBar tabs={barTabs} onSelect={selectTab} covered={fullscreen !== null} />
{/snippet}

<AppShell
  nav={navPinned ? navColumn : undefined}
  start={layout.compact ? undefined : startButtons}
  end={layout.compact ? compactEnd : undefined}
  screen={tab === 'chats'
    ? chatsScreen
    : tab === 'chat' && pageRoute.kind === 'chat'
      ? noChatScreen
      : tab === 'files'
        ? filesScreen
        : undefined}
  bottom={tab === null ? undefined : shellTabBar}
>
  {#snippet tabs()}
    {#if layout.compact}
      {@render switcher()}
    {:else}
      <WorkspaceTabs
        tabs={tabViews}
        activeId={workspaces.activeId}
        onSelect={selectWorkspace}
        onClose={closeTab}
        onOpenFolder={showPicker}
        onMove={(id: string, index: number) => {
          workspaces.move(id as WorkspaceId, index);
        }}
      />
    {/if}
  {/snippet}
  {#if workspaces.loadState.kind === 'failed'}
    <div class="notice">
      <Panel role="alert">
        <span class="notice-text">Couldn't load workspaces: {workspaces.loadState.message}</span>
        <Button
          variant="primary"
          onclick={() => {
            void workspaces.load();
          }}
        >
          Retry
        </Button>
      </Panel>
    </div>
  {:else if workspaces.activeId}
    <WorkspacePage
      workspaceId={workspaces.activeId}
      {focusRoute}
      {bindings}
      {mac}
      onCommands={(commands: BoardCommands | null) => {
        boardCommands = commands;
      }}
      onSearchFiles={() => {
        openOmni('/');
      }}
    />
  {:else if workspaces.loadState.kind === 'ready' && routeWorkspaceId(router.route) === null}
    <EmptyPage onOpenFolder={showPicker} onSelectWorkspace={selectWorkspace} />
  {/if}

  {#snippet overlays()}
    {#if fullscreen}
      {#key routePath(fullscreen)}
        {#if fullscreen.kind === 'agent'}
          <AgentPage
            workspaceId={fullscreen.workspaceId}
            agentId={fullscreen.agentId}
            footer={tab === 'chat' ? tabBar : undefined}
          />
        {:else if fullscreen.kind === 'github'}
          <GithubPage workspaceId={fullscreen.workspaceId} itemId={fullscreen.itemId} />
        {:else if fullscreen.kind === 'note'}
          <NotePage workspaceId={fullscreen.workspaceId} itemId={fullscreen.itemId} />
        {:else if fullscreen.kind === 'diff'}
          <DiffPage workspaceId={fullscreen.workspaceId} itemId={fullscreen.itemId} />
        {:else}
          <FilePage workspaceId={fullscreen.workspaceId} itemId={fullscreen.itemId} />
        {/if}
      {/key}
    {/if}

    {#if router.route.kind === 'history'}
      <HistorySearchPage onClose={closeOverlay} />
    {:else if router.route.kind === 'historyReader'}
      {#key routePath(router.route)}
        <HistoryReaderPage
          machine={router.route.machine}
          conversationId={router.route.conversationId}
          at={router.route.at}
          onContinue={continueChat}
        />
      {/key}
    {:else if router.route.kind === 'usage'}
      <UsagePage onClose={closeOverlay} />
    {/if}

    {#if router.route.kind === 'settings'}
      <SettingsPage
        workspaceId={router.route.workspaceId}
        section={router.route.section}
        {retentionWarnings}
      />
    {/if}

    {#if !navPinned && !layout.compact}{@render sideNav(false)}{/if}

    <OmniSearchPage
      open={omniOpen}
      initialQuery={omniQuery}
      commands={boardCommands}
      onClose={() => {
        omniOpen = false;
      }}
      onReopenChat={openChat}
      onOpenFolder={showPicker}
      onSettings={openSettings}
      onHistory={openHistory}
      onUsage={openUsage}
    />

    <FolderPicker
      open={pickerOpen}
      machines={machineChoices}
      machine={pickerMachine}
      onMachine={(id: string) => {
        pickerMachine = id;
      }}
      homeDir={workspaces.homeDirOf(pickerMachineId)}
      listDirs={(path?: string) => workspaces.listDirs(path, pickerMachineId)}
      createDir={(parent: string, name: string) =>
        workspaces.createDir(parent, name, pickerMachineId)}
      onOpen={openFolder}
      onClose={() => {
        pickerOpen = false;
      }}
    />
  {/snippet}
</AppShell>

<style>
  .warning-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--color-warning);
  }

  .notice {
    display: grid;
    place-items: center;
    height: 100%;
  }

  .notice-text {
    padding: 0 var(--space-3);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
