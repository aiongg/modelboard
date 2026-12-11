<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { z } from 'zod';
  import { createHttpAgentGateway } from './lib/api/httpAgentGateway.ts';
  import { createHttpAuthGateway } from './lib/api/httpAuthGateway.ts';
  import { createHttpBoardGateway } from './lib/api/httpBoardGateway.ts';
  import { createHttpCommandGateway } from './lib/api/httpCommandGateway.ts';
  import { createHttpClient } from './lib/api/httpClient.ts';
  import { createHttpDiffGateway } from './lib/api/httpDiffGateway.ts';
  import { createHttpFileGateway } from './lib/api/httpFileGateway.ts';
  import { createHttpGithubGateway } from './lib/api/httpGithubGateway.ts';
  import { createHttpSettingsGateway } from './lib/api/httpSettingsGateway.ts';
  import { createHttpUploadGateway } from './lib/api/httpUploadGateway.ts';
  import { createHttpWorkspaceGateway } from './lib/api/httpWorkspaceGateway.ts';
  import { INPUT_DEVICE_PREFERENCES } from './lib/core/wheel.ts';
  import { watchAppUpdate } from './lib/realtime/appUpdate.ts';
  import {
    createChatActivityStream,
    createEventSourceStreams,
  } from './lib/realtime/eventSourceStream.ts';
  import { RealtimeSync } from './lib/realtime/realtimeSync.ts';
  import { retryLater } from './lib/realtime/retryLater.ts';
  import { onWake } from './lib/realtime/wake.ts';
  import { browserHistory, Router } from './lib/routing/router.svelte.ts';
  import { AgentsStore } from './lib/state/agentsStore.svelte.ts';
  import { AuthStore } from './lib/state/authStore.svelte.ts';
  import { BoardStores } from './lib/state/boardStore.svelte.ts';
  import { ChatActivityStore } from './lib/state/chatActivityStore.svelte.ts';
  import {
    setAgentsStore,
    setAuthStore,
    setBoardStores,
    setChatActivityStore,
    setCommandsStore,
    setDevicePrefsStore,
    setLayoutStore,
    setDiffGateway,
    setFileGateway,
    setRouter,
    setGithubStore,
    setSettingsStore,
    setUploadsStore,
    setViewportStore,
    setWorkspacesStore,
  } from './lib/state/context.ts';
  import { animate } from './lib/actions/animate.ts';
  import { CommandsStore } from './lib/state/commandsStore.svelte.ts';
  import { DevicePrefsStore } from './lib/state/devicePrefsStore.svelte.ts';
  import { LayoutStore } from './lib/state/layoutStore.svelte.ts';
  import { GithubStore } from './lib/state/githubStore.svelte.ts';
  import { SettingsStore } from './lib/state/settingsStore.svelte.ts';
  import { UploadsStore } from './lib/state/uploadsStore.svelte.ts';
  import { ViewportStore } from './lib/state/viewportStore.svelte.ts';
  import { WorkspacesStore } from './lib/state/workspacesStore.svelte.ts';
  import { createIndexedDbUploadStorage } from './lib/storage/indexedDbUploads.ts';
  import { createLocalKeyedStorage } from './lib/storage/localKeyedStorage.ts';
  import {
    SavedAttachments,
    SavedMessage,
    SavedOps,
    SavedTimestamp,
  } from './lib/storage/savedRecords.ts';
  import { createLocalViewportStorage } from './lib/storage/localViewportStorage.ts';
  import { SaveQueue } from './lib/sync/saveQueue.ts';
  import LoginPage from './pages/LoginPage.svelte';
  import ShellPage from './pages/ShellPage.svelte';

  // Composition root: the only place that picks concrete adapters.
  const http = createHttpClient({
    onUnauthorized: () => {
      authStore.markSignedOut();
    },
  });
  const authStore = new AuthStore(createHttpAuthGateway(http));
  const boardGateway = createHttpBoardGateway(http);
  const saveQueue = new SaveQueue({
    gateway: boardGateway,
    journal: createLocalKeyedStorage('save', SavedOps),
    onPermanentFailure: (op, error) => {
      console.error(`Dropped ${op.kind} for ${op.itemId}`, error);
      if (op.kind === 'pickUpAgent') agentsStore.pickUpFailed(op.fromAgentId, op.input, error);
      // Show what the server has, e.g. the window another device reopened for the same chat.
      boardStores.reloadAll();
    },
  });
  const agentsStore = new AgentsStore(createHttpAgentGateway(http), {
    drafts: createLocalKeyedStorage('draft', z.string()),
    draftAttachments: createLocalKeyedStorage('draft-attachments', SavedAttachments),
    outbox: createLocalKeyedStorage('outbox', SavedMessage),
    seen: createLocalKeyedStorage('seen', SavedTimestamp),
  });
  const settingsStore = new SettingsStore(createHttpSettingsGateway(http));
  const boardStores = new BoardStores({
    gateway: boardGateway,
    queue: saveQueue,
    agents: agentsStore,
    windowSize: () => settingsStore.settings.windowSize,
  });
  const uploadsStore = new UploadsStore(
    createHttpUploadGateway({
      onUnauthorized: () => {
        authStore.markSignedOut();
      },
    }),
    createIndexedDbUploadStorage(),
  );
  const chatActivityStore = new ChatActivityStore();
  const workspaceGateway = createHttpWorkspaceGateway(http);
  const connectChatActivity = createChatActivityStream({
    // A 401 from any request returns the app to the login page.
    onConnectFailed: () => {
      workspaceGateway.getMeta().catch(() => undefined);
    },
  });
  const workspacesStore = new WorkspacesStore(workspaceGateway);
  const commandsStore = new CommandsStore(createHttpCommandGateway(http));
  const githubStore = new GithubStore(createHttpGithubGateway(http));
  const viewportStore = new ViewportStore(createLocalViewportStorage(), animate);
  const layoutStore = new LayoutStore();
  const devicePrefsStore = new DevicePrefsStore(
    createLocalKeyedStorage('device', z.union([z.enum(INPUT_DEVICE_PREFERENCES), z.boolean()])),
  );
  const router = new Router(browserHistory);
  // A deploy restarts the server, so a reconnect is when a new build can appear.
  const appUpdate = watchAppUpdate();
  const realtime = new RealtimeSync(boardStores, agentsStore, createEventSourceStreams(), () => {
    saveQueue.retryNow();
    void appUpdate.check();
  });
  const stopWake = onWake(() => {
    saveQueue.retryNow();
    uploadsStore.retryFailed();
  });

  setAuthStore(authStore);
  setBoardStores(boardStores);
  setAgentsStore(agentsStore);
  setChatActivityStore(chatActivityStore);
  setWorkspacesStore(workspacesStore);
  setSettingsStore(settingsStore);
  setCommandsStore(commandsStore);
  setGithubStore(githubStore);
  setViewportStore(viewportStore);
  setLayoutStore(layoutStore);
  setDevicePrefsStore(devicePrefsStore);
  setRouter(router);
  setUploadsStore(uploadsStore);
  setFileGateway(createHttpFileGateway(http));
  setDiffGateway(createHttpDiffGateway(http));
  void authStore.check();

  const signedIn = $derived(authStore.state.kind === 'authenticated');

  $effect(() => {
    if (!signedIn) return;
    untrack(() => {
      void workspacesStore.load();
      void settingsStore.load();
      void agentsStore.resume();
      void uploadsStore.resume();
    });
  });

  // A startup that failed for lack of a server retries by itself.
  let failedStarts = 0;
  $effect(() => {
    const noSession = authStore.state.kind === 'failed';
    const noWorkspaces = signedIn && workspacesStore.loadState.kind === 'failed';
    if (signedIn && workspacesStore.loadState.kind === 'ready') failedStarts = 0;
    if (!noSession && !noWorkspaces) return;
    failedStarts += 1;
    return retryLater(() => {
      if (noSession) void authStore.check();
      else {
        void workspacesStore.load();
        void settingsStore.load();
      }
    }, failedStarts);
  });

  // Only the workspace on screen streams events; the others refresh when shown again.
  $effect(() => {
    const id = signedIn ? workspacesStore.activeId : null;
    untrack(() => {
      realtime.follow(id);
    });
  });

  // Every workspace's chat activity, for the navigation; each (re)connect sends all of it.
  $effect(() => {
    if (!signedIn) return;
    const feed = connectChatActivity((chats) => {
      chatActivityStore.replace(chats);
    });
    return () => {
      feed.close();
    };
  });

  onDestroy(() => {
    realtime.dispose();
    appUpdate.dispose();
    stopWake();
    boardStores.dispose();
    saveQueue.dispose();
    router.dispose();
  });
</script>

{#if signedIn}
  <ShellPage />
{:else}
  <LoginPage />
{/if}
