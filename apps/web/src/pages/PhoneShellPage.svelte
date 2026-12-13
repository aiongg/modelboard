<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import type { BoardSlotRef, ProjectId } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import IconButton from '../components/atoms/IconButton.svelte';
  import NavFooter from '../components/molecules/NavFooter.svelte';
  import BoardRows from '../components/organisms/BoardRows.svelte';
  import FolderPicker from '../components/organisms/FolderPicker.svelte';
  import SideNav from '../components/organisms/SideNav.svelte';
  import PhoneShell from '../components/templates/PhoneShell.svelte';
  import type {
    BoardTileSlot,
    LoadedTileSlot,
    NavItemView,
    SearchResultView,
  } from '../components/types.ts';
  import { isMacPlatform } from '../lib/actions/keyboard.ts';
  import { longPress } from '../lib/actions/longPress.ts';
  import { swipe } from '../lib/actions/swipe.ts';
  import { retentionWarnings as retentionWarningsFor } from '../lib/core/retention.ts';
  import { mergeSearchResults } from '../lib/core/searchResults.ts';
  import { resolveBindings } from '../lib/core/shortcuts.ts';
  import type { SwipeStep } from '../lib/core/swipe.ts';
  import { railOfSearch, railSearch } from '../lib/routing/railRoute.ts';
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
    getUploadsStore,
    getAuthStore,
    getBoardSlotsStore,
    getBoardStores,
    getFoldersStore,
    getHistoryStore,
    getMachinesStore,
    getProjectsStore,
    getRouter,
    getSearchStore,
    getSettingsStore,
    getTasksStore,
  } from '../lib/state/context.ts';
  import { boardTileSlots } from './boardTiles.ts';
  import ChatViewPage from './ChatViewPage.svelte';
  import ClosedPage from './ClosedPage.svelte';
  import { deskKeydown } from './deskKeys.ts';
  import { FolderPicking } from './folderPicking.svelte.ts';
  import HistoryReaderPage from './HistoryReaderPage.svelte';
  import HistorySearchPage from './HistorySearchPage.svelte';
  import { startChat, startChatWith } from './newChat.ts';
  import type { PageChrome } from './pageChrome.ts';
  import { PinnedNav } from './pinnedNav.ts';
  import { goBack } from './railNav.svelte.ts';
  import SettingsPage from './SettingsPage.svelte';
  import { pageRouteOf, showRoute } from './shellRoute.ts';
  import { TaskNavViews } from './taskNavViews.ts';
  import TaskPage from './TaskPage.svelte';
  import UsagePage from './UsagePage.svelte';

  /**
   * Small screens: home lists the board as rows, then the side nav's search and lists; a task,
   * chat or Closed shows full screen over it, and a task's context rail as routes of its own.
   */
  const auth = getAuthStore();
  const router = getRouter();
  const projects = getProjectsStore();
  const machines = getMachinesStore();
  const settings = getSettingsStore();
  const tasks = getTasksStore();
  const slots = getBoardSlotsStore();
  const boards = getBoardStores();
  const agents = getAgentsStore();
  const folders = getFoldersStore();
  const history = getHistoryStore();
  const views = new TaskNavViews(tasks, projects, slots);
  const pinnedNav = new PinnedNav(slots, tasks, router);

  $effect(() => {
    if (projects.loadState.kind !== 'ready') return;
    showRoute(router, projects, tasks, agents);
  });

  const page = $derived(pageRouteOf(router));
  const retentionWarnings = $derived([
    ...retentionWarningsFor(settings.retention, settings.accounts),
    ...machines.list.flatMap((m) => {
      const machine = settings.of(m.id);
      return retentionWarningsFor(machine.retention, machine.accounts, m.name);
    }),
  ]);

  // Home: the board's rows, then the side nav's lists.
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
  const everything = $derived(views.listed(null));
  const chips = $derived(views.chips(everything));
  const boardRows = $derived.by(() => {
    const rows = new Map(everything.map((r) => [r.view.id, r.view]));
    const inOrder = [...slots.slots].sort((a, b) => a.index - b.index);
    return boardTileSlots(inOrder, rows, tasks, Date.now()).filter(
      (slot): slot is LoadedTileSlot => slot.tile !== null,
    );
  });

  const pathOf = (ref: BoardSlotRef) =>
    ref.kind === 'task' ? taskPath(ref.id) : chatViewPath(ref.id);

  function open(item: NavItemView) {
    router.navigate(pathOf(item.ref));
  }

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

  /** A long press on a row pins it to the board, or unpins it. */
  const holdRow = (item: NavItemView) =>
    longPress(() => {
      if (slots.isPinned(item.ref)) slots.remove(item.ref);
      else slots.pin(item.ref);
    });
  const holdSlot = (slot: BoardTileSlot) =>
    longPress(() => {
      slots.remove(slot.ref);
    });

  const uploads = getUploadsStore();
  const picker = new FolderPicking(
    projects,
    machines,
    folders,
    boards,
    router,
    (id, text, files) => {
      startChatWith({ ...chatDeps, agents, uploads }, id, text, files);
    },
  );
  const chatDeps = { projects, boards, settings, slots, router, pickFolder: picker.show };

  // The view over home: a task, a chat or Closed, with its page's header and rail.
  let chrome = $state.raw<PageChrome>({});
  const viewShown = $derived(
    page.kind === 'task' || page.kind === 'chatView' || page.kind === 'closed',
  );
  const rail = $derived(page.kind === 'task' ? railOfSearch(router.search) : null);

  /** What the view's top bar's back leads to when the browser has nothing to go back to. */
  const parent = $derived.by(() => {
    if (page.kind !== 'task' || rail === null) return boardPath();
    const path = taskPath(page.taskId);
    return rail.target === null ? path : `${path}?${railSearch(null)}`;
  });

  function back() {
    goBack(router, parent);
  }

  function toggleRail() {
    if (page.kind !== 'task') return;
    if (rail === null) router.navigate(`${taskPath(page.taskId)}?${railSearch(null)}`);
    else if (rail.target === null) back();
    else router.navigate(taskPath(page.taskId), { replace: true });
  }

  /** The pinned task or chat on screen, for swiping to its neighbours. */
  const shownRef = $derived.by((): BoardSlotRef | null => {
    if (page.kind === 'task') {
      const task = tasks.task(page.taskId);
      return task ? views.refOfTask(task) : null;
    }
    if (page.kind === 'chatView') {
      const agent = tasks.agent(page.agentId) ?? agents.get(page.agentId);
      return agent ? views.refOfChat(agent) : null;
    }
    return null;
  });
  const swipeToNeighbour = swipe((step: SwipeStep) => {
    if (rail === null) pinnedNav.step(shownRef, step);
  });

  let searchElement = $state<HTMLInputElement | undefined>();

  function focusSearch() {
    if (viewShown) router.navigate(boardPath());
    requestAnimationFrame(() => {
      searchElement?.focus();
      searchElement?.select();
    });
  }

  const onKeydown = deskKeydown({
    router,
    bindings: resolveBindings(),
    mac: isMacPlatform(),
    focusSearch,
  });

  function closeOverlay() {
    router.dismiss(boardPath());
  }

  const setChrome = (next: PageChrome) => {
    chrome = next;
  };
</script>

<svelte:window onkeydown={onKeydown} />

<svelte:head>
  {#if !viewShown}<title>Board · Modelboard</title>{/if}
</svelte:head>

{#snippet board()}
  <BoardRows
    slots={boardRows}
    onOpen={(slot: BoardTileSlot) => {
      router.navigate(pathOf(slot.ref));
    }}
    holdRow={holdSlot}
  />
{/snippet}

{#snippet home()}
  <SideNav
    compact
    bind:searchElement
    onBoardPage
    currentId={null}
    onClosedPage={false}
    {query}
    onQuery={(next: string) => {
      query = next;
    }}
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
    onBoard={() => undefined}
    onNew={() => {
      startChat(chatDeps, projectFilter);
    }}
    onClosed={() => {
      router.navigate(closedPath());
    }}
    {holdRow}
    {board}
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

{#snippet railToggle()}
  <IconButton
    icon={PanelRight}
    label={rail === null ? 'Show context' : 'Hide context'}
    size="sm"
    active={rail !== null}
    aria-expanded={rail !== null}
    onclick={toggleRail}
  />
{/snippet}

{#snippet header()}
  <IconButton icon={ArrowLeft} label="Back" size="sm" onclick={back} />
  {@render chrome.header?.()}
{/snippet}

{#snippet view()}
  {#if page.kind === 'task'}
    {#key page.taskId}
      <TaskPage taskId={page.taskId} {railToggle} onChrome={setChrome} compact />
    {/key}
  {:else if page.kind === 'chatView'}
    {#key page.agentId}
      <ChatViewPage agentId={page.agentId} onChrome={setChrome} compact />
    {/key}
  {:else if page.kind === 'closed'}
    <ClosedPage onChrome={setChrome} />
  {/if}
{/snippet}

<PhoneShell
  {home}
  view={viewShown ? view : undefined}
  {header}
  rail={chrome.rail}
  railShown={rail !== null}
  gesture={swipeToNeighbour}
>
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
</PhoneShell>
