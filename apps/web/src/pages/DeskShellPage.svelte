<script lang="ts">
  import PanelLeft from '@lucide/svelte/icons/panel-left';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import type { ProjectId, Rect } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import { innerWidth } from 'svelte/reactivity/window';
  import IconButton from '../components/atoms/IconButton.svelte';
  import NavFooter from '../components/molecules/NavFooter.svelte';
  import FolderPicker from '../components/organisms/FolderPicker.svelte';
  import SideNav from '../components/organisms/SideNav.svelte';
  import AppShell from '../components/templates/AppShell.svelte';
  import type { NavItemView, SearchResultView } from '../components/types.ts';
  import { mergeSearchResults } from '../lib/core/searchResults.ts';
  import { boardDrag, slotAt, type BoardDragPayload } from '../lib/actions/boardDrag.ts';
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
  import { byRecent } from '../lib/core/tabs.ts';
  import {
    boardPath,
    chatViewPath,
    closedPath,
    historyPath,
    routePath,
    settingsPath,
    taskPath,
    usagePath,
  } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getAuthStore,
    getBoardSlotsStore,
    getBoardStores,
    getDevicePrefsStore,
    getFoldersStore,
    getLayoutStore,
    getMachinesStore,
    getProjectsStore,
    getRouter,
    getSearchStore,
    getHistoryStore,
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
  import HistoryReaderPage from './HistoryReaderPage.svelte';
  import HistorySearchPage from './HistorySearchPage.svelte';
  import type { PageChrome } from './pageChrome.ts';
  import SettingsPage from './SettingsPage.svelte';
  import { pageRouteOf, showRoute } from './shellRoute.ts';
  import { TaskNavViews } from './taskNavViews.ts';
  import TaskPage from './TaskPage.svelte';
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
  const layout = getLayoutStore();
  const folders = getFoldersStore();
  const history = getHistoryStore();
  const views = new TaskNavViews(tasks, projects, slots);

  $effect(() => {
    if (projects.loadState.kind !== 'ready') return;
    showRoute(router, projects, layout, devicePrefs, tasks, agents);
  });

  const page = $derived(pageRouteOf(router));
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

  // Side nav lists.
  let query = $state('');
  let projectFilter = $state<ProjectId | null>(null);
  /** Recent as last shown, so rows keep their places. */
  let shownRecent = $state.raw<readonly string[]>([]);
  const listed = $derived(views.listed(projectFilter));
  const recent = $derived(views.recent(listed, shownRecent));
  $effect(() => {
    const ids = recent.map((r) => r.id);
    untrack(() => {
      if (ids.length !== shownRecent.length || ids.some((id, i) => id !== shownRecent[i])) {
        shownRecent = ids;
      }
    });
  });
  const todos = $derived(
    listed.filter((r) => r.view.ref.kind === 'task' && r.view.status === 'todo').map((r) => r.view),
  );
  const all = $derived(listed.map((r) => r.view));
  const search = getSearchStore();
  $effect(() => {
    search.set(query, projectFilter);
  });
  const results = $derived.by(() => {
    if (query.trim() === '') return [];
    return mergeSearchResults(views.search(listed, query), search.hits, views.hitResolver());
  });
  const chips = $derived(views.chips(views.listed(null)));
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
    else router.navigate(`${taskPath(result.taskId)}?card=${result.cardId}`);
  }

  /** The history screen, searching the text of earlier chats. */
  function searchChatText(text: string) {
    history.set({ query: text });
    router.navigate(historyPath());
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
    router.navigate(item.ref.kind === 'task' ? taskPath(item.ref.id) : chatViewPath(item.ref.id));
  }

  // Rows dragged onto the board.
  let incoming = $state.raw<BoardDragState | null>(null);
  const dragRow = (item: NavItemView) =>
    boardDrag({
      payload: (): BoardDragPayload => ({
        ref: item.ref,
        label:
          item.number === null
            ? `${item.projectKey} ${item.title}`
            : `${item.projectKey}-${String(item.number)} ${item.title}`,
      }),
      onMove: (payload, point) => {
        incoming = { ref: payload.ref, over: slotAt(point) };
      },
      onEnd: (payload, end) => {
        incoming = null;
        if (end.slot !== null) slots.place(payload.ref, end.slot);
      },
    });

  const picker = new FolderPicking(projects, machines, folders, boards, router, () => null);

  /**
   * Starts a chat in the filtered project, else the most recent one, and opens it; given a
   * board slot, pins it there and zooms in from the slot.
   */
  function newChat(at?: { readonly slot: number; readonly from: Rect }) {
    const projectId = projectFilter ?? byRecent(projects.tabs)[0]?.id ?? null;
    if (projectId === null) {
      picker.show();
      return;
    }
    const board = boards.get(projectId);
    board.ensureLoaded();
    const start = () => {
      const size = board.newWindowSize('agent');
      const defaults = settings.of(projects.machineOf(projectId)).settings;
      const itemId = board.createAgent(board.freeRectNear({ x: 0, y: 0 }, size), defaults);
      const item = itemId === null ? undefined : board.items.get(itemId);
      if (item?.kind !== 'agent') return;
      const agentId = item.data.agentId;
      if (at) {
        slots.place({ kind: 'chat', id: agentId, machine: projects.machineOf(projectId) }, at.slot);
        zoomHandoff.open(navKey('chat', agentId), at.from);
      }
      router.navigate(chatViewPath(agentId));
    };
    if (board.loadState.kind === 'ready') start();
    else void board.load().then(start);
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
  <SideNav
    bind:searchElement
    onBoardPage={page.kind === 'home'}
    {currentId}
    onClosedPage={page.kind === 'closed'}
    {query}
    onQuery={(next: string) => {
      query = next;
    }}
    searchHint={searchKeys?.text}
    projects={chips}
    {projectFilter}
    onProjectFilter={(id: ProjectId | null) => {
      projectFilter = id;
    }}
    {recent}
    {todos}
    {all}
    {results}
    searchPending={search.pending}
    onSelect={open}
    onSelectResult={openResult}
    onSearchChatText={searchChatText}
    onBoard={() => {
      router.navigate(boardPath());
    }}
    onNew={() => {
      newChat();
    }}
    onClosed={() => {
      router.navigate(closedPath());
    }}
    {dragRow}
  >
    {#snippet footer()}
      <NavFooter
        onHistory={() => {
          router.navigate(historyPath());
        }}
        onUsage={() => {
          router.navigate(usagePath());
        }}
        onSettings={() => {
          router.navigate(settingsPath(null));
        }}
        settingsWarning={retentionWarnings.length > 0}
        onLogOut={() => {
          void auth.logout();
        }}
      />
    {/snippet}
  </SideNav>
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
  {:else if page.kind === 'closed'}
    <ClosedPage
      onChrome={(next: PageChrome) => {
        chrome = next;
      }}
    />
  {:else if page.kind === 'home'}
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
