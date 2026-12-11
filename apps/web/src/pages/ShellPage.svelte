<script lang="ts">
  import LogOut from '@lucide/svelte/icons/log-out';
  import Menu from '@lucide/svelte/icons/menu';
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
  import FolderPicker from '../components/organisms/FolderPicker.svelte';
  import SideNav from '../components/organisms/SideNav.svelte';
  import WorkspaceTabs from '../components/organisms/WorkspaceTabs.svelte';
  import AppShell from '../components/templates/AppShell.svelte';
  import type {
    ChatView,
    MachineChoice,
    NeedsYouView,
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
  import { needsYou, workspaceActivity, type ChatAttention } from '../lib/core/attention.ts';
  import { baseName, byRecent, filterByPath, tabAfterClose } from '../lib/core/tabs.ts';
  import { retentionWarnings as retentionWarningsFor } from '../lib/core/retention.ts';
  import { formatElapsed } from '../lib/core/usage.ts';
  import {
    agentPath,
    parseRoute,
    routePath,
    routeWorkspaceId,
    settingsPath,
    workspacePath,
    type SettingsSection,
  } from '../lib/routing/routes.ts';
  import {
    getAuthStore,
    getAgentsStore,
    getBoardStores,
    getChatActivityStore,
    getDevicePrefsStore,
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
  import { backToBoard, type ItemRoute } from './itemRoutes.ts';
  import DiffPage from './DiffPage.svelte';
  import GithubPage from './GithubPage.svelte';
  import FilePage from './FilePage.svelte';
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
    if (!navShown) return;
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
    const workspaceId = routeWorkspaceId(route);
    if (workspaceId === null) {
      const latest = byRecent(workspaces.tabs)[0];
      if (latest) {
        const path =
          route.kind === 'settings'
            ? settingsPath(latest.id, route.section)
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
  const navWorkspaceViews = $derived<WorkspaceView[]>(
    filterByPath(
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
      navQuery,
    ),
  );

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

  /** Chats of every workspace that need the user and match the query, most urgent first. */
  const needsYouViews = $derived<NeedsYouView[]>(
    needsYou(chatAttention).flatMap((chat) => {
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
    }),
  );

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

  /** Goes to a chat that needs the user, in its own workspace. */
  function openNeedsYou(chat: NeedsYouView) {
    if (chat.workspaceId === activeBoard?.workspaceId) {
      openChat(chat.id);
      return;
    }
    leaveNav();
    router.navigate(agentPath(chat.workspaceId as WorkspaceId, chat.id as AgentId));
  }

  const activeTab = $derived(tabViews.find((t) => t.id === workspaces.activeId));
  // Settings lie over the page they were opened from, which stays as it was.
  const pageRoute = $derived(
    router.route.kind === 'settings' && router.under !== null
      ? parseRoute(router.under)
      : router.route,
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

  function selectWorkspace(id: string) {
    router.navigate(workspacePath(id as WorkspaceId));
  }

  function closeTab(id: string) {
    const closing = id as WorkspaceId;
    const wasActive = closing === workspaces.activeId;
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
    if (!boardCommands || fullscreen) return false;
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
      backToBoard(router, fullscreen.workspaceId);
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
    // Taken by the focused control (a list, an editor), or a dialog, popover, menu or the
    // settings screen has the keys.
    if (event.defaultPrevented || isOverlayOpen() || router.route.kind === 'settings') return;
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
    onPinnedChange={layout.compact ? undefined : setNavPinned}
    compact={layout.compact}
    query={navQuery}
    onQuery={(query: string) => {
      navQuery = query;
    }}
    needsYou={needsYouViews}
    onSelectNeedsYou={openNeedsYou}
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

<AppShell nav={navPinned ? navColumn : undefined}>
  {#snippet start()}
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
    <IconButton
      icon={Search}
      label="Search"
      size="sm"
      title={searchKeys ? `Search (${searchKeys.text})` : 'Search'}
      aria-keyshortcuts={searchKeys?.aria}
      onclick={() => {
        openOmni('');
      }}
    />
  {/snippet}

  {#snippet tabs()}
    <WorkspaceTabs
      tabs={tabViews}
      activeId={workspaces.activeId}
      compact={layout.compact}
      onSelect={selectWorkspace}
      onClose={closeTab}
      onOpenFolder={showPicker}
      onMove={(id: string, index: number) => {
        workspaces.move(id as WorkspaceId, index);
      }}
    />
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
          <AgentPage workspaceId={fullscreen.workspaceId} agentId={fullscreen.agentId} />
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

    {#if router.route.kind === 'settings'}
      <SettingsPage
        workspaceId={router.route.workspaceId}
        section={router.route.section}
        {retentionWarnings}
      />
    {/if}

    {#if !navPinned}{@render sideNav(false)}{/if}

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
