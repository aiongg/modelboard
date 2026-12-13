<script lang="ts">
  import Menu from '@lucide/svelte/icons/menu';
  import Search from '@lucide/svelte/icons/search';
  import type { ProjectId } from '@modelboard/shared';
  import { flushSync, untrack } from 'svelte';
  import IconButton from '../components/atoms/IconButton.svelte';
  import LoadFailed from '../components/molecules/LoadFailed.svelte';
  import NavFooter from '../components/molecules/NavFooter.svelte';
  import ChatsScreen from '../components/organisms/ChatsScreen.svelte';
  import FolderPicker from '../components/organisms/FolderPicker.svelte';
  import NoChatScreen from '../components/organisms/NoChatScreen.svelte';
  import LegacySideNav from '../components/organisms/LegacySideNav.svelte';
  import TabBar from '../components/organisms/TabBar.svelte';
  import ProjectSwitcher from '../components/organisms/ProjectSwitcher.svelte';
  import ProjectTabs from '../components/organisms/ProjectTabs.svelte';
  import LegacyShell from '../components/templates/LegacyShell.svelte';
  import { isMacPlatform } from '../lib/actions/keyboard.ts';
  import { retentionWarnings as retentionWarningsFor } from '../lib/core/retention.ts';
  import { resolveBindings, shortcutLabel } from '../lib/core/shortcuts.ts';
  import { routePath, routeProjectId } from '../lib/routing/routes.ts';
  import { routeTab, type Tab } from '../lib/routing/tabs.ts';
  import {
    getAuthStore,
    getAgentsStore,
    getBoardStores,
    getChatActivityStore,
    getDevicePrefsStore,
    getFoldersStore,
    getHistoryStore,
    getLayoutStore,
    getMachinesStore,
    getRouter,
    getSettingsStore,
    getViewportStore,
    getProjectsStore,
    getTasksStore,
  } from '../lib/state/context.ts';
  import type { BoardCommands } from './boardCommands.ts';
  import EmptyPage from './EmptyPage.svelte';
  import FilesPage from './FilesPage.svelte';
  import { FolderPicking } from './folderPicking.svelte.ts';
  import HistoryReaderPage from './HistoryReaderPage.svelte';
  import HistorySearchPage from './HistorySearchPage.svelte';
  import ItemFullscreenPage from './ItemFullscreenPage.svelte';
  import OmniSearchPage from './OmniSearchPage.svelte';
  import SettingsPage from './SettingsPage.svelte';
  import { shellActions } from './shellActions.ts';
  import { shellKeydown } from './shellKeys.ts';
  import { ShellNav } from './shellNav.svelte.ts';
  import { itemRouteOf, pageRouteOf, showRoute } from './shellRoute.ts';
  import { barTabs } from './shellTabs.ts';
  import UsagePage from './UsagePage.svelte';
  import ProjectPage from './ProjectPage.svelte';

  const auth = getAuthStore();
  const projects = getProjectsStore();
  const machines = getMachinesStore();
  const folders = getFoldersStore();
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
  const devicePrefs = getDevicePrefsStore();

  $effect(() => {
    if (projects.loadState.kind !== 'ready') return;
    showRoute(router, projects, layout, devicePrefs, getTasksStore(), getAgentsStore());
  });

  const activeBoard = $derived(projects.activeId ? boards.get(projects.activeId) : null);
  const pageRoute = $derived(pageRouteOf(router));
  const itemRoute = $derived(itemRouteOf(pageRoute));
  // Large screens focus the item's window on the board; small ones open it full screen.
  const focusRoute = $derived(layout.compact ? null : itemRoute);
  const fullscreen = $derived(
    layout.compact && itemRoute?.projectId === projects.activeId ? itemRoute : null,
  );
  /** Small screens' tab; null on large screens, which have none. */
  const tab = $derived<Tab | null>(layout.compact ? routeTab(pageRoute) : null);

  const nav = new ShellNav({
    projects,
    machines,
    agents: getAgentsStore(),
    chatActivity: getChatActivityStore(),
    layout,
    devicePrefs,
    board: () => activeBoard,
    tab: () => tab,
  });
  const {
    selectProject,
    openChat,
    openProjectChat,
    pickProject,
    selectTab,
    closeTab,
    openSettings,
    openHistory,
    openUsage,
    closeOverlay,
  } = shellActions({
    router,
    projects,
    devicePrefs,
    camera: getViewportStore(),
    history: getHistoryStore(),
    board: () => activeBoard,
    leaveNav: nav.leave,
  });

  // The Chat tab comes back to the chat last open full screen, also after a reload.
  $effect(() => {
    const shown = fullscreen;
    if (shown?.kind !== 'agent') return;
    untrack(() => {
      devicePrefs.setLastChat({ projectId: shown.projectId, agentId: shown.agentId });
    });
  });

  const barTabViews = $derived(barTabs(tab, nav.needingYou.length));

  const mac = isMacPlatform();
  const bindings = resolveBindings();
  const searchKeys = shortcutLabel(bindings, 'omniSearch', mac);

  /** The shown board's commands, while its page is mounted. */
  let boardCommands = $state.raw<BoardCommands | null>(null);
  const picker = new FolderPicking(
    projects,
    machines,
    folders,
    boards,
    router,
    () => boardCommands,
  );

  /** Starts a chat in the shown project, opened full screen with the composer focused. */
  const newChat = $derived(
    boardCommands
      ? () => {
          nav.leave();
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

  const onKeydown = shellKeydown({
    router,
    projects,
    bindings,
    mac,
    boardCommands: () => boardCommands,
    fullscreen: () => fullscreen,
    tab: () => tab,
    openOmni,
    selectProject,
  });

  function logOut() {
    nav.leave();
    void auth.logout();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<svelte:head>
  <title>{nav.activeTab ? `${nav.activeTab.label} · Modelboard` : 'Modelboard'}</title>
</svelte:head>

{#snippet sideNav(pinned: boolean)}
  <LegacySideNav
    {pinned}
    open={nav.drawerOpen}
    onClose={nav.close}
    onPinnedChange={nav.setPinned}
    query={nav.query}
    onQuery={nav.setQuery}
    needsYou={nav.needsYouViews}
    onSelectNeedsYou={openProjectChat}
    chatsProject={nav.activeTab?.label ?? null}
    chats={nav.chats}
    searchingChats={nav.searchingChats}
    projects={nav.filteredProjects}
    onSelectChat={openChat}
    onSelectProject={pickProject}
    onOpenFolder={() => {
      nav.leave();
      picker.show();
    }}
  >
    {#snippet footer()}
      <NavFooter
        onHistory={() => {
          openHistory();
        }}
        onUsage={openUsage}
        onSettings={() => {
          openSettings();
        }}
        settingsWarning={retentionWarnings.length > 0}
        onLogOut={logOut}
      />
    {/snippet}
  </LegacySideNav>
{/snippet}

{#snippet navColumn()}
  {@render sideNav(true)}
{/snippet}

{#snippet startButtons()}
  {#if !nav.pinned}
    <IconButton
      icon={Menu}
      label="Menu"
      size="sm"
      dot={retentionWarnings.length > 0}
      onclick={() => {
        nav.drawerOpen = true;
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
    query={nav.query}
    onQuery={nav.setQuery}
    needsYou={nav.needsYouViews}
    recent={nav.recent}
    onSelectChat={openProjectChat}
    closedProject={nav.activeTab?.label ?? null}
    closed={nav.closed}
    onSelectClosed={openChat}
    searchingChats={nav.searchingChats}
    projects={nav.filteredProjects}
    onSelectProject={pickProject}
    {switcher}
    onNewChat={newChat}
    onSettings={() => {
      openSettings();
    }}
    onHistory={() => {
      openHistory();
    }}
    onUsage={openUsage}
    settingsWarning={retentionWarnings.length > 0}
    onLogOut={logOut}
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
  <ProjectSwitcher
    current={nav.activeTab ?? null}
    projects={nav.projects}
    onSelect={selectProject}
    onClose={closeTab}
    onOpenFolder={picker.show}
  />
{/snippet}

{#snippet filesScreen()}
  {#if projects.activeId}
    {#key projects.activeId}
      <FilesPage projectId={projects.activeId} header={switcher} />
    {/key}
  {/if}
{/snippet}

{#snippet tabBar()}
  <TabBar tabs={barTabViews} onSelect={selectTab} />
{/snippet}

{#snippet shellTabBar()}
  <TabBar tabs={barTabViews} onSelect={selectTab} covered={fullscreen !== null} />
{/snippet}

<LegacyShell
  nav={nav.pinned ? navColumn : undefined}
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
      <ProjectTabs
        tabs={nav.tabs}
        activeId={projects.activeId}
        onSelect={selectProject}
        onClose={closeTab}
        onOpenFolder={picker.show}
        onMove={(id: string, index: number) => {
          projects.move(id as ProjectId, index);
        }}
      />
    {/if}
  {/snippet}
  {#if projects.loadState.kind === 'failed'}
    <div class="notice">
      <LoadFailed
        message={`Couldn't load projects: ${projects.loadState.message}`}
        onRetry={() => {
          void projects.load();
        }}
      />
    </div>
  {:else if projects.activeId}
    <ProjectPage
      projectId={projects.activeId}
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
  {:else if projects.loadState.kind === 'ready' && routeProjectId(router.route) === null}
    <EmptyPage onOpenFolder={picker.show} onSelectProject={selectProject} />
  {/if}

  {#snippet overlays()}
    {#if fullscreen}
      <ItemFullscreenPage route={fullscreen} chatFooter={tab === 'chat' ? tabBar : undefined} />
    {/if}

    {#if router.route.kind === 'history'}
      <HistorySearchPage onClose={closeOverlay} />
    {:else if router.route.kind === 'historyReader'}
      {#key routePath(router.route)}
        <HistoryReaderPage
          machine={router.route.machine}
          conversationId={router.route.conversationId}
          at={router.route.at}
          onContinue={picker.continueChat}
        />
      {/key}
    {:else if router.route.kind === 'usage'}
      <UsagePage onClose={closeOverlay} />
    {/if}

    {#if router.route.kind === 'settings'}
      <SettingsPage
        projectId={router.route.projectId}
        section={router.route.section}
        {retentionWarnings}
      />
    {/if}

    {#if !nav.pinned && !layout.compact}{@render sideNav(false)}{/if}

    <OmniSearchPage
      open={omniOpen}
      initialQuery={omniQuery}
      commands={boardCommands}
      onClose={() => {
        omniOpen = false;
      }}
      onReopenChat={openChat}
      onOpenFolder={picker.show}
      onSettings={openSettings}
      onHistory={openHistory}
      onUsage={openUsage}
    />

    <FolderPicker
      open={picker.open}
      machines={picker.choices}
      machine={picker.machine}
      onMachine={picker.setMachine}
      homeDir={projects.homeDirOf(picker.machineId)}
      listing={folders.listing}
      loading={folders.loading}
      error={folders.error}
      opening={folders.opening}
      onList={picker.list}
      onCreateDir={picker.createDir}
      onOpen={picker.openFolder}
      onClose={picker.close}
    />
  {/snippet}
</LegacyShell>

<style>
  .notice {
    display: grid;
    place-items: center;
    height: 100%;
  }
</style>
