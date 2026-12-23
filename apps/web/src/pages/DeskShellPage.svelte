<script lang="ts">
  import PanelLeft from '@lucide/svelte/icons/panel-left';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import type { ProjectId } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import { innerWidth } from 'svelte/reactivity/window';
  import IconButton from '../components/atoms/IconButton.svelte';
  import FolderPicker from '../components/organisms/FolderPicker.svelte';
  import SideNav from '../components/organisms/SideNav.svelte';
  import AppShell from '../components/templates/AppShell.svelte';
  import type { NavItemView, SearchResultView } from '../components/types.ts';
  import { mergeSearchResults } from '../lib/core/searchResults.ts';
  import { isMacPlatform } from '../lib/actions/keyboard.ts';
  import { resizeEdge } from '../lib/actions/resizeEdge.ts';
  import { zoomIn } from '../lib/actions/zoom.ts';
  import type { BoardDragState } from '../lib/core/boardGrid.ts';
  import { retentionWarnings as retentionWarningsFor } from '../lib/core/retention.ts';
  import {
    clampNavWidth,
    clampRailWidth,
    shellColumns,
    toggleSide,
  } from '../lib/core/shellLayout.ts';
  import { resolveBindings, shortcutLabel } from '../lib/core/shortcuts.ts';
  import {
    boardPath,
    editGroupsPath,
    newChatPath,
    chatViewPath,
    agentsPath,
    closedPath,
    routePath,
    settingsPath,
    taskPath,
    usagePath,
    historyReaderPath,
  } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getUploadsStore,
    getAuthStore,
    getBoardSlotsStore,
    getBoardStores,
    getDevicePrefsStore,
    getFoldersStore,
    getProjectFoldersStore,
    getMachinesStore,
    getProjectsStore,
    getRouter,
    getSearchStore,
    getSettingsStore,
    getTasksStore,
  } from '../lib/state/context.ts';
  import { navKey } from '../lib/state/tasksStore.svelte.ts';
  import { zoomHandoff } from '../lib/state/zoomHandoff.ts';
  import BoardPage from './BoardPage.svelte';
  import ChatViewPage from './ChatViewPage.svelte';
  import ClosedPage from './ClosedPage.svelte';
  import { deskKeydown } from './deskKeys.ts';
  import { FolderPicking } from './folderPicking.svelte.ts';
  import { NavPinDrag } from './navPinDrag.svelte.ts';
  import { JustPinned } from './justPinned.svelte.ts';
  import { NavRowCommands } from './navRowCommands.svelte.ts';
  import { openItemProject, openItemProjects, startChatWith } from './newChat.ts';
  import EditGroupsPage from './EditGroupsPage.svelte';
  import NewChatPage from './NewChatPage.svelte';
  import HistoryReaderPage from './HistoryReaderPage.svelte';
  import type { PageChrome } from './pageChrome.ts';
  import SettingsPage from './SettingsPage.svelte';
  import { pageRouteOf, showRoute } from './shellRoute.ts';
  import { HomeNav } from './homeNav.svelte.ts';
  import { unpinIdle } from './unpinIdle.ts';
  import { TaskNavViews } from './taskNavViews.ts';
  import TaskPage from './TaskPage.svelte';
  import { loadNavUsage, navUsage, navUsageAccounts } from './navUsage.ts';
  import AgentsPage from './AgentsPage.svelte';
  import UsagePage from './UsagePage.svelte';

  const auth = getAuthStore();
  const router = getRouter();
  const projects = getProjectsStore();
  const machines = getMachinesStore();
  const settings = getSettingsStore();
  const devicePrefs = getDevicePrefsStore();
  const tasks = getTasksStore();
  const slots = getBoardSlotsStore();
  const boards = getBoardStores();
  const agents = getAgentsStore();
  const folders = getFoldersStore();
  const projectFolders = getProjectFoldersStore();
  const views = new TaskNavViews(tasks, projects, slots);

  $effect(() => {
    if (projects.loadState.kind !== 'ready') return;
    showRoute(router, projects, tasks, agents);
  });

  const page = $derived(pageRouteOf(router));
  // The usage badge in the nav's top bar, and which rows the project tree shows as recent.
  let now = $state(Date.now());
  $effect(() => {
    loadNavUsage(settings, machines);
    const timer = setInterval(() => {
      now = Date.now();
      loadNavUsage(settings, machines);
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  });
  const usage = $derived(navUsage(settings, now));
  const usageAccounts = $derived(navUsageAccounts(settings, machines));
  const retentionWarnings = $derived([
    ...retentionWarningsFor(settings.retention, settings.accounts),
    ...machines.list.flatMap((m) => {
      const machine = settings.of(m.id);
      return retentionWarningsFor(machine.retention, machine.accounts, m.name);
    }),
  ]);

  // Layout: side nav, main column, context rail.
  let chrome = $state.raw<PageChrome>({});
  const columns = $derived(
    shellColumns(devicePrefs.shell, innerWidth.current ?? 1440, chrome.rail !== undefined),
  );

  function toggle(side: 'nav' | 'rail') {
    const shown = side === 'nav' ? columns.navShown : columns.railShown;
    devicePrefs.setShell(toggleSide(devicePrefs.shell, side, shown));
  }

  const navResize = resizeEdge({
    width: () => columns.navWidth,
    onResize: (width) => {
      devicePrefs.setShell({ ...devicePrefs.shell, navWidth: clampNavWidth(width) });
    },
    onEnd: () => undefined,
  });
  const railResize = resizeEdge({
    side: 'left',
    width: () => columns.railWidth,
    onResize: (width) => {
      devicePrefs.setShell({
        ...devicePrefs.shell,
        railWidth: clampRailWidth(width, innerWidth.current ?? 1440),
      });
    },
    onEnd: () => undefined,
  });

  // Side nav: one list, pinned first.
  let query = $state('');
  const listed = $derived(views.listed(null));
  const homeNav = new HomeNav(
    views,
    projectFolders,
    devicePrefs,
    () => listed,
    () => now,
  );
  const search = getSearchStore();
  $effect(() => {
    search.set(query, null);
  });
  const results = $derived.by(() => {
    if (query.trim() === '') return [];
    return mergeSearchResults(
      views.search(listed, query),
      search.hits,
      views.hitResolver(),
      search.passages,
    );
  });
  const currentId = $derived(
    page.kind === 'task'
      ? navKey('task', page.taskId)
      : page.kind === 'chatView'
        ? navKey('chat', page.agentId)
        : null,
  );

  /** A task opens with the card in its context rail, a chat and a task row as they are. */
  function openResult(result: SearchResultView) {
    if (result.kind === 'row') open(result.item);
    else if (result.kind === 'passage') {
      router.navigate(historyReaderPath(result.machine, result.conversationId, result.seq));
    } else router.navigate(`${taskPath(result.taskId)}?card=${result.cardId}`);
  }

  // A task or chat opened from a board tile zooms in from it; the board zooms back out to the
  // view shown last.
  $effect(() => {
    const key = currentId;
    const home = page.kind === 'home';
    untrack(() => {
      if (key !== null) {
        const from = zoomHandoff.take(key);
        if (from) zoomIn(from);
        zoomHandoff.viewed(key);
      } else if (!home) {
        zoomHandoff.viewed(null);
      }
    });
  });

  function open(item: NavItemView) {
    homeNav.opened(item.id);
    router.navigate(item.ref.kind === 'task' ? taskPath(item.ref.id) : chatViewPath(item.ref.id));
  }

  const justPinned = new JustPinned();
  const rowCommands = new NavRowCommands(tasks, slots, {
    onPinned: justPinned.mark,
    // As the chat's own Close chat does.
    onChatClosed: (item) => {
      if (item.id === currentId) router.navigate(boardPath());
    },
  });

  // Rows dragged within the nav's pins, or onto the board.
  let incoming = $state.raw<BoardDragState | null>(null);
  const pinDrag = new NavPinDrag(slots, {
    pinned: () => homeNav.pinned,
    onHold: rowCommands.hold,
    onOver: (ref, slot) => {
      incoming = { ref, over: slot };
    },
    onEnd: (payload, end) => {
      incoming = null;
      if (end.slot !== null) slots.place(payload.ref, end.slot);
    },
  });

  const uploads = getUploadsStore();
  const picker = new FolderPicking(projects, machines, folders, boards, (id, text, files) => {
    startChatWith({ ...chatDeps, agents, uploads }, id, text, files);
  });

  const chatDeps = { projects, boards, settings, slots, router };

  const openProjects = openItemProjects(tasks, agents);

  /**
   * Opens the new chat screen on the project of the task or chat on screen, else the group's
   * (`HomeNav.newChatProject`), pinning the chat to a slot if given.
   */
  function newChat(at?: { readonly slot: number }) {
    const project = homeNav.newChatProject(openItemProject(page, openProjects));
    router.navigate(newChatPath({ project, slot: at?.slot ?? null }));
  }

  let searchElement = $state<HTMLInputElement | undefined>();

  function focusSearch() {
    if (!columns.navShown) toggle('nav');
    // The nav mounts on the next frame when it was hidden.
    requestAnimationFrame(() => {
      searchElement?.focus();
      searchElement?.select();
    });
  }

  const mac = isMacPlatform();
  const bindings = resolveBindings();
  const searchKeys = shortcutLabel(bindings, 'omniSearchSlash', mac);
  const onKeydown = deskKeydown({ router, bindings, mac, focusSearch });

  function closeOverlay() {
    router.dismiss(boardPath());
  }

  // Edit groups takes the side nav's place, so the nav shows while it is open.
  const editingGroups = $derived(router.route.kind === 'editGroups');
  $effect(() => {
    if (!editingGroups) return;
    untrack(() => {
      if (!columns.navShown) toggle('nav');
    });
  });
</script>

<svelte:window onkeydown={onKeydown} />

{#snippet navToggle()}
  <IconButton
    icon={PanelLeft}
    label={columns.navShown ? 'Hide navigation' : 'Show navigation'}
    size="sm"
    aria-expanded={columns.navShown}
    dot={!columns.navShown && retentionWarnings.length > 0}
    onclick={() => {
      toggle('nav');
    }}
  />
{/snippet}

{#snippet railToggle()}
  <IconButton
    icon={PanelRight}
    label={columns.railShown ? 'Hide context' : 'Show context'}
    size="sm"
    active={columns.railShown}
    aria-expanded={columns.railShown}
    onclick={() => {
      toggle('rail');
    }}
  />
{/snippet}

{#snippet nav()}
  {#if editingGroups}
    <EditGroupsPage />
  {:else}
    {@render sideNav()}
  {/if}
{/snippet}

{#snippet sideNav()}
  <SideNav
    bind:searchElement
    onBoardPage={page.kind === 'home'}
    {currentId}
    {query}
    onQuery={(next: string) => {
      query = next;
    }}
    searchHint={searchKeys?.text}
    groups={homeNav.groups}
    group={homeNav.group}
    onGroup={homeNav.setGroup}
    onEditGroups={() => {
      router.navigate(editGroupsPath());
    }}
    pinned={homeNav.pinned}
    idlePins={homeNav.idlePins}
    landed={justPinned.ids}
    idleOpen={homeNav.idleOpen}
    onIdleOpen={homeNav.setIdleOpen}
    onUnpinIdle={() => {
      unpinIdle(slots, tasks, homeNav.idlePins, justPinned.mark);
    }}
    view={homeNav.view}
    onView={homeNav.setView}
    tree={homeNav.tree}
    recent={homeNav.recent}
    isNodeOpen={homeNav.isOpen}
    onNodeOpen={homeNav.setOpen}
    onNewIn={(project: ProjectId) => {
      router.navigate(newChatPath({ project, slot: null }));
    }}
    {results}
    searchPending={search.pending}
    onSelect={open}
    onSelectResult={openResult}
    onBoard={() => {
      router.navigate(boardPath());
    }}
    onNew={() => {
      newChat();
    }}
    onClosed={() => {
      router.navigate(closedPath());
    }}
    onAgents={() => {
      router.navigate(agentsPath());
    }}
    onUsage={() => {
      router.navigate(usagePath());
    }}
    onSettings={() => {
      router.navigate(settingsPath(null));
    }}
    settingsWarning={retentionWarnings.length > 0}
    usagePercent={usage?.percent ?? null}
    usageWarn={usage?.warn ?? false}
    {usageAccounts}
    onLogOut={() => {
      void auth.logout();
    }}
    dragRow={pinDrag.row}
    pinDrag={pinDrag.view}
    rowActions={rowCommands}
    rowMenu={rowCommands.menu}
    onRowMenuDismiss={rowCommands.closeMenu}
  />
{/snippet}

<AppShell
  {navToggle}
  {nav}
  navShown={columns.navShown}
  navWidth={columns.navWidth}
  {navResize}
  header={chrome.header}
  rail={chrome.rail}
  railShown={columns.railShown}
  cover={chrome.cover}
  railWidth={columns.railWidth}
  {railResize}
>
  {#if page.kind === 'task'}
    {#key page.taskId}
      <TaskPage
        taskId={page.taskId}
        {railToggle}
        onChrome={(next: PageChrome) => {
          chrome = next;
        }}
      />
    {/key}
  {:else if page.kind === 'chatView'}
    {#key page.agentId}
      <ChatViewPage
        agentId={page.agentId}
        onChrome={(next: PageChrome) => {
          chrome = next;
        }}
      />
    {/key}
  {:else if page.kind === 'newChat'}
    <NewChatPage
      onOpenFolder={picker.pickFor}
      onChrome={(next: PageChrome) => {
        chrome = next;
      }}
    />
  {:else if page.kind === 'closed'}
    <ClosedPage
      onChrome={(next: PageChrome) => {
        chrome = next;
      }}
    />
  {:else if page.kind === 'home' || page.kind === 'editGroups'}
    <!-- Edit groups opened by its address has no page under it: the board shows. -->
    <BoardPage
      {incoming}
      onSearch={focusSearch}
      onNew={newChat}
      searchHint={searchKeys?.text}
      onChrome={(next: PageChrome) => {
        chrome = next;
      }}
    />
  {/if}

  {#snippet overlays()}
    {#if router.route.kind === 'historyReader'}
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
    {:else if router.route.kind === 'agents'}
      <AgentsPage onClose={closeOverlay} />
    {/if}

    {#if router.route.kind === 'settings'}
      <SettingsPage
        projectId={router.route.projectId}
        section={router.route.section}
        {retentionWarnings}
      />
    {/if}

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
</AppShell>
