<script lang="ts">
  import LogOut from '@lucide/svelte/icons/log-out';
  import Menu from '@lucide/svelte/icons/menu';
  import type { UpdateSettingsPatch, WorkspaceId } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import Button from '../components/atoms/Button.svelte';
  import Icon from '../components/atoms/Icon.svelte';
  import IconButton from '../components/atoms/IconButton.svelte';
  import Panel from '../components/atoms/Panel.svelte';
  import FolderPicker from '../components/organisms/FolderPicker.svelte';
  import NavDrawer from '../components/organisms/NavDrawer.svelte';
  import DeviceSettings from '../components/organisms/DeviceSettings.svelte';
  import SettingsPanel from '../components/organisms/SettingsPanel.svelte';
  import WorkspaceHistory from '../components/organisms/WorkspaceHistory.svelte';
  import WorkspaceTabs from '../components/organisms/WorkspaceTabs.svelte';
  import AppShell from '../components/templates/AppShell.svelte';
  import type { WorkspaceView } from '../components/types.ts';
  import { baseName, byRecent, tabAfterClose } from '../lib/core/tabs.ts';
  import type { InputDevicePreference } from '../lib/core/wheel.ts';
  import { workspacePath } from '../lib/routing/routes.ts';
  import {
    getAuthStore,
    getDevicePrefsStore,
    getLayoutStore,
    getRouter,
    getSettingsStore,
    getWorkspacesStore,
  } from '../lib/state/context.ts';
  import AgentPage from './AgentPage.svelte';
  import EmptyPage from './EmptyPage.svelte';
  import WorkspacePage from './WorkspacePage.svelte';

  const auth = getAuthStore();
  const workspaces = getWorkspacesStore();
  const settings = getSettingsStore();
  const layout = getLayoutStore();
  const devicePrefs = getDevicePrefsStore();
  const router = getRouter();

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

  const activeTab = $derived(tabViews.find((t) => t.id === workspaces.activeId));
  const agentRoute = $derived(router.route.kind === 'agent' ? router.route : null);
  // Large screens focus the agent's window on the board; small ones open it full screen.
  const focusAgentId = $derived(agentRoute && !layout.compact ? agentRoute.agentId : null);
  const fullscreenAgent = $derived(
    agentRoute && layout.compact && agentRoute.workspaceId === workspaces.activeId
      ? agentRoute
      : null,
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
      onclick={() => {
        drawerOpen = true;
      }}
    />
    <WorkspaceHistory
      workspaces={historyViews}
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
    <WorkspacePage workspaceId={workspaces.activeId} {focusAgentId} />
  {:else if workspaces.loadState.kind === 'ready'}
    <EmptyPage onOpenFolder={showPicker} onSelectWorkspace={selectWorkspace} />
  {/if}

  {#snippet overlays()}
    {#if fullscreenAgent}
      {#key fullscreenAgent.agentId}
        <AgentPage workspaceId={fullscreenAgent.workspaceId} agentId={fullscreenAgent.agentId} />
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
