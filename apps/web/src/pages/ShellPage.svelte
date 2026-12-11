<script lang="ts">
  import LogOut from '@lucide/svelte/icons/log-out';
  import Menu from '@lucide/svelte/icons/menu';
  import {
    centredRect,
    chatActivityAt,
    ITEM_KIND_SPECS,
    titleMatches,
    type AgentId,
    type UpdateSettingsPatch,
    type WorkspaceId,
  } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import Button from '../components/atoms/Button.svelte';
  import Icon from '../components/atoms/Icon.svelte';
  import IconButton from '../components/atoms/IconButton.svelte';
  import Panel from '../components/atoms/Panel.svelte';
  import FolderPicker from '../components/organisms/FolderPicker.svelte';
  import NavDrawer from '../components/organisms/NavDrawer.svelte';
  import DeviceSettings from '../components/organisms/DeviceSettings.svelte';
  import { retentionWarnings as retentionWarningsFor } from '../lib/core/retention.ts';
  import SettingsPanel from '../components/organisms/SettingsPanel.svelte';
  import WorkspaceHistory from '../components/organisms/WorkspaceHistory.svelte';
  import WorkspaceTabs from '../components/organisms/WorkspaceTabs.svelte';
  import AppShell from '../components/templates/AppShell.svelte';
  import type { ChatView, WorkspaceView } from '../components/types.ts';
  import { baseName, byRecent, tabAfterClose } from '../lib/core/tabs.ts';
  import { formatElapsed } from '../lib/core/usage.ts';
  import type { InputDevicePreference } from '../lib/core/wheel.ts';
  import { agentPath, routePath, workspacePath } from '../lib/routing/routes.ts';
  import {
    getAuthStore,
    getBoardStores,
    getDevicePrefsStore,
    getLayoutStore,
    getRouter,
    getSettingsStore,
    getViewportStore,
    getWorkspacesStore,
  } from '../lib/state/context.ts';
  import AgentPage from './AgentPage.svelte';
  import EmptyPage from './EmptyPage.svelte';
  import type { ItemRoute } from './itemRoutes.ts';
  import GithubPage from './GithubPage.svelte';
  import FilePage from './FilePage.svelte';
  import NotePage from './NotePage.svelte';
  import WorkspacePage from './WorkspacePage.svelte';

  const auth = getAuthStore();
  const workspaces = getWorkspacesStore();
  const settings = getSettingsStore();
  const retentionWarnings = $derived(retentionWarningsFor(settings.retention, settings.accounts));
  const layout = getLayoutStore();
  const devicePrefs = getDevicePrefsStore();
  const router = getRouter();
  const boards = getBoardStores();
  const camera = getViewportStore();

  /** Waits for a pause in typing before searching message text on the server. */
  const CHAT_SEARCH_DELAY_MS = 250;

  let drawerOpen = $state(false);
  let pickerOpen = $state(false);

  // The route decides the active tab: a closed workspace in the URL reopens as a tab, an
  // unknown one goes home, and home shows the most recent tab when any is open.
  $effect(() => {
    if (workspaces.loadState.kind !== 'ready') return;
    const route = router.route;
    if (route.kind === 'not_found') {
      router.navigate('/', { replace: true });
      return;
    }
    if (route.kind === 'home') {
      const latest = byRecent(workspaces.tabs)[0];
      if (latest) router.navigate(workspacePath(latest.id), { replace: true });
      else workspaces.activeId = null;
      return;
    }
    const workspace = workspaces.all.get(route.workspaceId);
    if (!workspace) {
      router.navigate('/', { replace: true });
      return;
    }
    if (!workspace.open) {
      untrack(() => {
        workspaces.reopen(workspace.id);
      });
    }
    workspaces.activeId = workspace.id;
  });

  const tabViews = $derived<WorkspaceView[]>(
    workspaces.tabs.map((w) => ({
      id: w.id,
      label: workspaces.label(w),
      path: workspaces.displayPath(w.path),
      open: true,
      href: workspacePath(w.id),
    })),
  );

  const historyViews = $derived<WorkspaceView[]>(
    workspaces.recent.map((w) => ({
      id: w.id,
      label: baseName(w.path),
      path: workspaces.displayPath(w.path),
      open: w.open,
      href: workspacePath(w.id),
    })),
  );

  const activeBoard = $derived(workspaces.activeId ? boards.get(workspaces.activeId) : null);
  let chatQuery = $state('');
  /** Snippets of the chats whose messages match, by agent id, for one workspace and query. */
  let chatHits = $state<{
    workspaceId: WorkspaceId;
    query: string;
    snippets: ReadonlyMap<string, string | null>;
  } | null>(null);
  const currentHits = $derived(
    chatHits?.workspaceId === activeBoard?.workspaceId && chatHits?.query === chatQuery.trim()
      ? chatHits.snippets
      : null,
  );

  // Titles match locally at once; message matches come from the server after a pause.
  $effect(() => {
    const board = activeBoard;
    const query = chatQuery.trim();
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

  const chatViews = $derived.by<ChatView[]>(() => {
    if (!activeBoard) return [];
    const query = chatQuery.trim();
    const now = Date.now();
    return activeBoard.closedAgents.flatMap((agent) => {
      const hit = currentHits?.has(agent.id) === true;
      if (!hit && !titleMatches(agent.title, query)) return [];
      return [
        {
          id: agent.id,
          title: agent.title,
          elapsed: formatElapsed(now - Date.parse(chatActivityAt(agent))),
          snippet: currentHits?.get(agent.id) ?? null,
        },
      ];
    });
  });

  /** Puts the chat's window back in view; small screens open the chat itself. */
  function reopenChat(id: string) {
    const board = activeBoard;
    if (!board) return;
    const agentId = id as AgentId;
    board.reopenAgent(agentId, centredRect(camera.worldCentre, ITEM_KIND_SPECS.agent.defaultSize));
    router.navigate(agentPath(board.workspaceId, agentId));
  }

  const activeTab = $derived(tabViews.find((t) => t.id === workspaces.activeId));
  const itemRoute = $derived<ItemRoute | null>(
    router.route.kind === 'agent' ||
      router.route.kind === 'note' ||
      router.route.kind === 'github' ||
      router.route.kind === 'file'
      ? router.route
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

  async function openFolder(path: string) {
    const workspace = await workspaces.openPath(path);
    pickerOpen = false;
    router.navigate(workspacePath(workspace.id));
  }

  function showPicker() {
    pickerOpen = true;
  }
</script>

<svelte:head>
  <title>{activeTab ? `${activeTab.label} · Modelboard` : 'Modelboard'}</title>
</svelte:head>

<AppShell>
  {#snippet start()}
    <IconButton
      icon={Menu}
      label="Menu"
      size="sm"
      dot={retentionWarnings.length > 0}
      onclick={() => {
        drawerOpen = true;
      }}
    />
    <WorkspaceHistory
      workspaces={historyViews}
      chats={chatViews}
      chatsAvailable={activeBoard !== null}
      searchingChats={chatQuery.trim() !== '' && currentHits === null}
      onChatQuery={(query: string) => {
        chatQuery = query;
      }}
      onSelectChat={reopenChat}
      onSelect={selectWorkspace}
      onOpenFolder={showPicker}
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
    <WorkspacePage workspaceId={workspaces.activeId} {focusRoute} />
  {:else if workspaces.loadState.kind === 'ready'}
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
        {:else}
          <FilePage workspaceId={fullscreen.workspaceId} itemId={fullscreen.itemId} />
        {/if}
      {/key}
    {/if}

    <NavDrawer
      open={drawerOpen}
      onClose={() => {
        drawerOpen = false;
      }}
    >
      <SettingsPanel
        settings={settings.settings}
        accounts={settings.accounts}
        models={settings.models}
        error={settings.error}
        {retentionWarnings}
        onChange={(patch: UpdateSettingsPatch) => {
          void settings.update(patch);
        }}
      />
      <DeviceSettings
        inputDevice={devicePrefs.inputDevice}
        onInputDevice={(value: InputDevicePreference) => {
          devicePrefs.setInputDevice(value);
        }}
      />
      {#snippet footer()}
        <Button
          onclick={() => {
            drawerOpen = false;
            void auth.logout();
          }}
        >
          <Icon icon={LogOut} size={16} />
          Log out
        </Button>
      {/snippet}
    </NavDrawer>

    <FolderPicker
      open={pickerOpen}
      homeDir={workspaces.homeDir}
      listDirs={(path?: string) => workspaces.listDirs(path)}
      createDir={(parent: string, name: string) => workspaces.createDir(parent, name)}
      onOpen={openFolder}
      onClose={() => {
        pickerOpen = false;
      }}
    />
  {/snippet}
</AppShell>

<style>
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
