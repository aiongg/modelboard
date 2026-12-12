<script lang="ts">
  import { AgentId, WorkspaceId, type MachineId } from '@modelboard/shared';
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
  import { createHttpHistoryGateway } from './lib/api/httpHistoryGateway.ts';
  import { createHttpAccountsGateway } from './lib/api/httpAccountsGateway.ts';
  import {
    createHttpHubLinkGateway,
    createHttpMachineGateway,
  } from './lib/api/httpMachineGateway.ts';
  import { MachineRouter } from './lib/api/machineRouter.ts';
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
  import { AccountsStore } from './lib/state/accountsStore.svelte.ts';
  import { AgentsStore } from './lib/state/agentsStore.svelte.ts';
  import { AuthStore } from './lib/state/authStore.svelte.ts';
  import { BoardStores } from './lib/state/boardStore.svelte.ts';
  import { ChatActivityStore } from './lib/state/chatActivityStore.svelte.ts';
  import {
    setAccountsStore,
    setAgentsStore,
    setAuthStore,
    setBoardStores,
    setChatActivityStore,
    setCommandsStore,
    setDevicePrefsStore,
    setLayoutStore,
    setHubLinkStore,
    setMachinesStore,
    setPairingStore,
    setDiffStores,
    setFilesStores,
    setFoldersStore,
    setRouter,
    setGithubStore,
    setHistoryStore,
    setUsageStore,
    setSettingsStore,
    setUploadsStore,
    setViewportStore,
    setWorkspacesStore,
  } from './lib/state/context.ts';
  import { animate } from './lib/actions/animate.ts';
  import { CommandsStore } from './lib/state/commandsStore.svelte.ts';
  import { DevicePrefsStore } from './lib/state/devicePrefsStore.svelte.ts';
  import { LayoutStore } from './lib/state/layoutStore.svelte.ts';
  import { HubLinkStore } from './lib/state/hubLinkStore.svelte.ts';
  import { MachinesStore } from './lib/state/machinesStore.svelte.ts';
  import { PairingStore } from './lib/state/pairingStore.svelte.ts';
  import { GithubStore } from './lib/state/githubStore.svelte.ts';
  import { HistoryStore } from './lib/state/historyStore.svelte.ts';
  import { UsageStore } from './lib/state/usageStore.svelte.ts';
  import { SettingsStore } from './lib/state/settingsStore.svelte.ts';
  import { DiffStores } from './lib/state/diffStore.svelte.ts';
  import { FilesStores } from './lib/state/filesStore.svelte.ts';
  import { FoldersStore } from './lib/state/foldersStore.svelte.ts';
  import { UploadsStore } from './lib/state/uploadsStore.svelte.ts';
  import { ViewportStore } from './lib/state/viewportStore.svelte.ts';
  import { WorkspacesStore } from './lib/state/workspacesStore.svelte.ts';
  import { createIndexedDbUploadStorage } from './lib/storage/indexedDbUploads.ts';
  import { createLocalKeyedStorage } from './lib/storage/localKeyedStorage.ts';
  import {
    SavedAttachments,
    SavedHistorySearch,
    SavedUsageInput,
    SavedMachineId,
    SavedMachineWorkspaces,
    SavedMessage,
    SavedOps,
    SavedTimestamp,
  } from './lib/storage/savedRecords.ts';
  import { createLocalViewportStorage } from './lib/storage/localViewportStorage.ts';
  import { SaveQueue } from './lib/sync/saveQueue.ts';
  import LoginPage from './pages/LoginPage.svelte';
  import ShellPage from './pages/ShellPage.svelte';

  const MACHINE_POLL_MS = 120_000;
  const MACHINE_POLL_OFFLINE_MS = 20_000;
  /**
   * A meaning search may take 20 s before it falls back to keywords; an account's sign-in may
   * wait 30 s for the CLI.
   */
  const SLOW_TIMEOUT_MS = 45_000;

  // Composition root: the only place that picks concrete adapters.
  const machineRouter = new MachineRouter(createLocalKeyedStorage('machine-of', SavedMachineId));
  const http = createHttpClient({
    onUnauthorized: () => {
      authStore.markSignedOut();
    },
    router: machineRouter,
  });
  const authStore = new AuthStore(createHttpAuthGateway(http));
  const boardGateway = createHttpBoardGateway(http, machineRouter);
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
      router: machineRouter,
    }),
    createIndexedDbUploadStorage(),
  );
  const chatActivityStore = new ChatActivityStore();
  const workspaceGateway = createHttpWorkspaceGateway(http, machineRouter);
  const streamOptions = {
    // A 401 from any request returns the app to the login page, and a machine that can't be
    // reached shows as offline.
    onConnectFailed: (machine: MachineId | null) => {
      workspaceGateway.getMeta(machine).catch(() => undefined);
    },
    routes: machineRouter,
  };
  const connectChatActivity = createChatActivityStream(streamOptions);
  const workspacesStore = new WorkspacesStore(
    workspaceGateway,
    createLocalKeyedStorage('machine-workspaces', SavedMachineWorkspaces),
  );
  const machineGateway = createHttpMachineGateway(http);
  const machinesStore = new MachinesStore(machineGateway);
  const pairingStore = new PairingStore(machineGateway, machinesStore);
  const hubLinkStore = new HubLinkStore(createHttpHubLinkGateway(http));
  const stopReachable = machineRouter.onReachable((machine, reachable) => {
    machinesStore.setOnline(machine, reachable);
  });
  const commandsStore = new CommandsStore(createHttpCommandGateway(http));
  const githubStore = new GithubStore(createHttpGithubGateway(http));
  // For requests that may take long: history search, and accounts, whose sign-in waits on the CLI.
  const slowHttp = createHttpClient({
    timeoutMs: SLOW_TIMEOUT_MS,
    onUnauthorized: () => {
      authStore.markSignedOut();
    },
    router: machineRouter,
  });
  const historyGateway = createHttpHistoryGateway(slowHttp);
  const accountsStore = new AccountsStore(createHttpAccountsGateway(slowHttp), {
    // New chats pick from the accounts an instance's settings list.
    onChanged: (machine) =>
      void (machine === null ? settingsStore.load() : settingsStore.loadMachine(machine)),
  });
  // Offline machines are skipped, so they never hold up the others.
  const onlineMachines = () => [
    null,
    ...machinesStore.list.filter((m) => m.online).map((m) => m.id),
  ];
  const historyStore = new HistoryStore(
    historyGateway,
    createLocalKeyedStorage('history', SavedHistorySearch),
    { machines: onlineMachines },
  );
  const usageStore = new UsageStore(
    historyGateway,
    createLocalKeyedStorage('usage', SavedUsageInput),
    { machines: onlineMachines },
  );
  const viewportStore = new ViewportStore(createLocalViewportStorage(), animate);
  const layoutStore = new LayoutStore();
  const devicePrefsStore = new DevicePrefsStore(
    createLocalKeyedStorage(
      'device',
      z.union([
        z.enum(INPUT_DEVICE_PREFERENCES),
        z.boolean(),
        z.object({ workspaceId: WorkspaceId, agentId: AgentId }),
      ]),
    ),
  );
  const router = new Router(browserHistory);
  // A deploy restarts the server, so a reconnect is when a new build can appear.
  const appUpdate = watchAppUpdate();
  const realtime = new RealtimeSync(
    boardStores,
    agentsStore,
    // Of the workspace streams, only a machine's is checked.
    createEventSourceStreams({
      ...streamOptions,
      onConnectFailed: (machine) => {
        if (machine !== null) streamOptions.onConnectFailed(machine);
      },
    }),
    () => {
      saveQueue.retryNow();
      void appUpdate.check();
    },
  );
  const stopWake = onWake(() => {
    saveQueue.retryNow();
    uploadsStore.retryFailed();
    if (authStore.state.kind === 'authenticated') void machinesStore.load();
  });

  setAuthStore(authStore);
  setBoardStores(boardStores);
  setAgentsStore(agentsStore);
  setChatActivityStore(chatActivityStore);
  setWorkspacesStore(workspacesStore);
  setSettingsStore(settingsStore);
  setAccountsStore(accountsStore);
  setCommandsStore(commandsStore);
  setGithubStore(githubStore);
  setViewportStore(viewportStore);
  setLayoutStore(layoutStore);
  setMachinesStore(machinesStore);
  setPairingStore(pairingStore);
  setHubLinkStore(hubLinkStore);
  setDevicePrefsStore(devicePrefsStore);
  setRouter(router);
  setHistoryStore(historyStore);
  setUsageStore(usageStore);
  setUploadsStore(uploadsStore);
  setFilesStores(new FilesStores(createHttpFileGateway(http, { routes: machineRouter })));
  setDiffStores(new DiffStores(createHttpDiffGateway(http)));
  setFoldersStore(new FoldersStore(workspaceGateway, workspacesStore));
  void authStore.check();

  const signedIn = $derived(authStore.state.kind === 'authenticated');

  $effect(() => {
    if (!signedIn) return;
    untrack(() => {
      void workspacesStore.load();
      void settingsStore.load();
      void machinesStore.load();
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
    const feed = connectChatActivity((chats, workspaces) => {
      chatActivityStore.replace(chats);
      workspacesStore.applyListed(null, workspaces);
    });
    return () => {
      feed.close();
    };
  });

  // Other machines: their workspaces, settings and chat activity. Each loads on its own, so a
  // slow or offline machine never holds up this instance's.
  const machineIds = $derived(machinesStore.list.map((m) => m.id).join(' '));
  let wasOnline = new Map<MachineId, boolean>();
  $effect(() => {
    const list = machinesStore.list;
    if (!signedIn || !machinesStore.attempted) return;
    untrack(() => {
      if (!machinesStore.loaded) {
        workspacesStore.machinesSettled();
        return;
      }
      workspacesStore.setMachines(list.map((m) => m.id));
      for (const id of wasOnline.keys()) {
        if (!list.some((m) => m.id === id)) chatActivityStore.drop(id);
      }
      const listings: Promise<void>[] = [];
      for (const machine of list) {
        const before = wasOnline.get(machine.id);
        const back = before === false && machine.online;
        if (before === undefined || back) {
          listings.push(workspacesStore.loadMachine(machine.id));
          void settingsStore.loadMachine(machine.id);
        }
        if (back) {
          saveQueue.retryNow();
          uploadsStore.retryFailed();
          agentsStore.retryUnsent((id) => machineRouter.machineOf(id) === machine.id);
        }
      }
      wasOnline = new Map(list.map((m) => [m.id, m.online]));
      if (!workspacesStore.settled) {
        void Promise.all(listings).then(() => {
          workspacesStore.machinesSettled();
        });
      }
    });
  });

  $effect(() => {
    if (!signedIn) return;
    const feeds = machineIds
      .split(' ')
      .filter((id) => id !== '')
      .map((id) =>
        connectChatActivity((chats, workspaces) => {
          chatActivityStore.replace(chats, id);
          workspacesStore.applyListed(id, workspaces);
        }, id),
      );
    return () => {
      for (const feed of feeds) feed.close();
    };
  });

  // The list asks every machine whether it answers; while one doesn't, it is asked more often,
  // to notice its return.
  $effect(() => {
    if (!signedIn) return;
    const offline = machinesStore.list.some((m) => !m.online);
    const timer = setInterval(
      () => {
        if (document.visibilityState === 'visible') void machinesStore.load();
      },
      offline ? MACHINE_POLL_OFFLINE_MS : MACHINE_POLL_MS,
    );
    return () => {
      clearInterval(timer);
    };
  });

  onDestroy(() => {
    stopReachable();
    historyStore.dispose();
    usageStore.dispose();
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
