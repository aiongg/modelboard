<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import type { BoardSlotRef, ProjectId } from '@modelboard/shared';
  import IconButton from '../components/atoms/IconButton.svelte';
  import FolderPicker from '../components/organisms/FolderPicker.svelte';
  import SideNav from '../components/organisms/SideNav.svelte';
  import PhoneShell from '../components/templates/PhoneShell.svelte';
  import type { NavItemView, SearchResultView } from '../components/types.ts';
  import { isMacPlatform } from '../lib/actions/keyboard.ts';
  import { swipe } from '../lib/actions/swipe.ts';
  import { retentionWarnings as retentionWarningsFor } from '../lib/core/retention.ts';
  import { mergeSearchResults } from '../lib/core/searchResults.ts';
  import { resolveBindings } from '../lib/core/shortcuts.ts';
  import type { SwipeStep } from '../lib/core/swipe.ts';
  import { mockupOfSearch, withoutMockup } from '../lib/routing/mockupRoute.ts';
  import { railOfSearch, railSearch } from '../lib/routing/railRoute.ts';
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
    getDevicePrefsStore,
    getUploadsStore,
    getAuthStore,
    getBoardSlotsStore,
    getBoardStores,
    getFoldersStore,
    getProjectFoldersStore,
    getMachinesStore,
    getProjectsStore,
    getRouter,
    getSearchStore,
    getSettingsStore,
    getTasksStore,
  } from '../lib/state/context.ts';
  import ChatViewPage from './ChatViewPage.svelte';
  import ClosedPage from './ClosedPage.svelte';
  import { deskKeydown } from './deskKeys.ts';
  import { FolderPicking } from './folderPicking.svelte.ts';
  import HistoryReaderPage from './HistoryReaderPage.svelte';
  import { NavPinDrag } from './navPinDrag.svelte.ts';
  import { JustPinned } from './justPinned.svelte.ts';
  import { NavRowCommands } from './navRowCommands.svelte.ts';
  import { openItemProject, openItemProjects, startChatWith } from './newChat.ts';
  import NewChatPage from './NewChatPage.svelte';
  import type { PageChrome } from './pageChrome.ts';
  import { PinnedNav } from './pinnedNav.ts';
  import { goBack } from './railNav.svelte.ts';
  import EditGroupsPage from './EditGroupsPage.svelte';
  import SettingsPage from './SettingsPage.svelte';
  import { pageRouteOf, showRoute } from './shellRoute.ts';
  import { HomeNav } from './homeNav.svelte.ts';
  import { unpinIdle } from './unpinIdle.ts';
  import { TaskNavViews } from './taskNavViews.ts';
  import TaskPage from './TaskPage.svelte';
  import { goUp, upLink } from './taskUp.ts';
  import { loadNavUsage, navUsage, navUsageAccounts } from './navUsage.ts';
  import AgentsPage from './AgentsPage.svelte';
  import UsagePage from './UsagePage.svelte';

  /**
   * Small screens: home is the side nav's one list; a task, chat or Closed shows full screen over
   * it, and a task's context rail as routes of its own.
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
  const devicePrefs = getDevicePrefsStore();
  const projectFolders = getProjectFoldersStore();
  const views = new TaskNavViews(tasks, projects, slots);
  const pinnedNav = new PinnedNav(slots, router);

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

  // Home: one list, pinned first.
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
  const justPinned = new JustPinned();
  const rowCommands = new NavRowCommands(tasks, slots, { onPinned: justPinned.mark });
  const pinDrag = new NavPinDrag(slots, {
    pinned: () => homeNav.pinned,
    onHold: rowCommands.hold,
  });

  const pathOf = (ref: BoardSlotRef) =>
    ref.kind === 'task' ? taskPath(ref.id) : chatViewPath(ref.id);

  function open(item: NavItemView) {
    homeNav.opened(item.id);
    router.navigate(pathOf(item.ref));
  }

  /** A task opens with the card in its context rail, a chat and a task row as they are. */
  function openResult(result: SearchResultView) {
    if (result.kind === 'row') open(result.item);
    else if (result.kind === 'passage') {
      router.navigate(historyReaderPath(result.machine, result.conversationId, result.seq));
    } else router.navigate(`${taskPath(result.taskId)}?card=${result.cardId}`);
  }

  const uploads = getUploadsStore();
  const picker = new FolderPicking(projects, machines, folders, boards, (id, text, files) => {
    startChatWith({ ...chatDeps, agents, uploads }, id, text, files);
  });
  const chatDeps = { projects, boards, settings, slots, router };

  // "+" sits on home, so a new chat takes the project of the task or chat shown last, else the
  // group's.
  const openProjects = openItemProjects(tasks, agents);
  let lastViewedProject = $state<ProjectId | null>(null);
  $effect(() => {
    const project = openItemProject(page, openProjects);
    if (project !== null) lastViewedProject = project;
  });

  // The view over home: a task, a chat or Closed, with its page's header and rail.
  let chrome = $state.raw<PageChrome>({});
  const viewShown = $derived(
    page.kind === 'task' ||
      page.kind === 'chatView' ||
      page.kind === 'closed' ||
      page.kind === 'newChat',
  );
  const rail = $derived(page.kind === 'task' ? railOfSearch(router.search) : null);
  const mockup = $derived(page.kind === 'task' ? mockupOfSearch(router.search) : null);

  /** What the view's top bar's back leads to when the browser has nothing to go back to. */
  const parent = $derived.by(() => {
    if (page.kind !== 'task') return boardPath();
    if (mockup !== null) return `${taskPath(page.taskId)}${withoutMockup(router.search)}`;
    if (rail === null) return boardPath();
    const path = taskPath(page.taskId);
    return rail.target === null ? path : `${path}?${railSearch(null)}`;
  });

  /** A task's or chat's own screen sits under home: its back opens home, whatever opened it. */
  const underHome = $derived(
    (page.kind === 'task' && rail === null && mockup === null) || page.kind === 'chatView',
  );

  function back() {
    if (underHome) router.goTo(boardPath());
    else goBack(router, parent);
  }

  /** A sub-task's own screen (no rail, no mockup) has an up arrow to its parent in place of back. */
  const up = $derived(
    page.kind === 'task' && rail === null && mockup === null
      ? upLink(
          tasks.task(page.taskId)?.parentId,
          (id) => tasks.task(id),
          (id) => projects.taskKeyOf(id),
        )
      : null,
  );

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
    if (rail === null && mockup === null) pinnedNav.step(shownRef, step);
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
  {#if !viewShown}<title>Modelboard</title>{/if}
</svelte:head>

{#snippet home()}
  <SideNav
    compact
    bind:searchElement
    onBoardPage
    currentId={null}
    {query}
    onQuery={(next: string) => {
      query = next;
    }}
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
    onBoard={() => undefined}
    onNew={() => {
      router.navigate(
        newChatPath({ project: homeNav.newChatProject(lastViewedProject), slot: null }),
      );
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
  <span class="back" style:--touch-min="48px">
    {#if up}
      {@const link = up}
      <IconButton
        icon={ArrowUp}
        label={link.label}
        title={link.label}
        size="sm"
        onclick={() => {
          goUp(router, link);
        }}
      />
    {:else}
      <IconButton icon={ArrowLeft} label="Back" size="sm" onclick={back} />
    {/if}
  </span>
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
  {:else if page.kind === 'newChat'}
    <NewChatPage onChrome={setChrome} onOpenFolder={picker.pickFor} compact />
  {/if}
{/snippet}

<PhoneShell
  {home}
  view={viewShown ? view : undefined}
  {header}
  rail={chrome.rail}
  railShown={rail !== null}
  cover={chrome.cover}
  gesture={swipeToNeighbour}
>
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
    {:else if router.route.kind === 'editGroups'}
      <EditGroupsPage compact />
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
