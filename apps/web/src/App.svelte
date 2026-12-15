<script lang="ts">
  import type { AgentId, MachineId } from '@modelboard/shared';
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
  import { createHttpSearchGateway } from './lib/api/httpSearchGateway.ts';
  import { createHttpAccountsGateway } from './lib/api/httpAccountsGateway.ts';
  import {
    createHttpHubLinkGateway,
    createHttpMachineGateway,
  } from './lib/api/httpMachineGateway.ts';
  import { MachineRouter } from './lib/api/machineRouter.ts';
  import { createHttpSettingsGateway } from './lib/api/httpSettingsGateway.ts';
  import { createHttpUploadGateway } from './lib/api/httpUploadGateway.ts';
  import { createHttpProjectGateway } from './lib/api/httpProjectGateway.ts';
  import { createHttpBoardSlotGateway, createHttpTaskGateway } from './lib/api/httpTaskGateway.ts';
  import { watchAppUpdate } from './lib/realtime/appUpdate.ts';
  import {
    createBoardEventStream,
    createChatActivityStream,
    createEventSourceStreams,
    createTaskFeedStream,
  } from './lib/realtime/eventSourceStream.ts';
  import { RealtimeSync } from './lib/realtime/realtimeSync.ts';
  import { retryLater } from './lib/realtime/retryLater.ts';
  import { onWake } from './lib/realtime/wake.ts';
  import { machineChanges, type MachineSeen } from './lib/core/machineChanges.ts';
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
    setPushStore,
    setMachinesStore,
    setPairingStore,
    setDiffStores,
    setFilesStores,
    setFoldersStore,
    setRouter,
    setGithubStore,
    setHistoryStore,
    setSearchStore,
    setUsageStore,
    setSettingsStore,
    setUploadsStore,
    setProjectsStore,
    setTasksStore,
    setAsksStore,
    setBoardSlotsStore,
    setTextDrafts,
  } from './lib/state/context.ts';
  import { AsksStore } from './lib/state/asksStore.svelte.ts';
  import { BoardSlotsStore } from './lib/state/boardSlotsStore.svelte.ts';
  import { PendingWrites } from './lib/state/pendingWrites.svelte.ts';
  import { TasksStore } from './lib/state/tasksStore.svelte.ts';
  import { TextDrafts } from './lib/state/textDrafts.svelte.ts';
  import { taskWriteSender } from './lib/state/taskWriteSender.ts';
  import { CommandsStore } from './lib/state/commandsStore.svelte.ts';
  import { DevicePrefsStore } from './lib/state/devicePrefsStore.svelte.ts';
  import { LayoutStore } from './lib/state/layoutStore.svelte.ts';
  import { createHttpPushGateway } from './lib/api/httpPushGateway.ts';
  import { createBrowserPushDevice } from './lib/realtime/browserPushDevice.ts';
  import { PushStore } from './lib/state/pushStore.svelte.ts';
  import { HubLinkStore } from './lib/state/hubLinkStore.svelte.ts';
  import { MachinesStore } from './lib/state/machinesStore.svelte.ts';
  import { PairingStore } from './lib/state/pairingStore.svelte.ts';
  import { GithubStore } from './lib/state/githubStore.svelte.ts';
  import { HistoryStore } from './lib/state/historyStore.svelte.ts';
  import { SearchStore } from './lib/state/searchStore.svelte.ts';
  import { UsageStore } from './lib/state/usageStore.svelte.ts';
  import { SettingsStore } from './lib/state/settingsStore.svelte.ts';
  import { DiffStores } from './lib/state/diffStore.svelte.ts';
  import { FilesStores } from './lib/state/filesStore.svelte.ts';
  import { FoldersStore } from './lib/state/foldersStore.svelte.ts';
  import { UploadsStore } from './lib/state/uploadsStore.svelte.ts';
  import { ProjectsStore } from './lib/state/projectsStore.svelte.ts';
  import { createIndexedDbUploadStorage } from './lib/storage/indexedDbUploads.ts';
  import { createLocalKeyedStorage } from './lib/storage/localKeyedStorage.ts';
  import {
    SavedAttachments,
    SavedHistorySearch,
    SavedUsageInput,
    SavedMachineId,
    SavedDevicePref,
    SavedMachineProjects,
    SavedMessage,
    SavedOps,
    SavedTaskWrite,
    SavedTimestamp,
  } from './lib/storage/savedRecords.ts';
  import { laneOf, SaveQueue } from './lib/sync/saveQueue.ts';
  import LoginPage from './pages/LoginPage.svelte';
  import ShellPage from './pages/ShellPage.svelte';

  const MACHINE_POLL_MS = 120_000;
  const MACHINE_POLL_OFFLINE_MS = 20_000;
  const MACHINE_POLL_MOVING_MS = 2_000;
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
      console.error(`Dropped ${op.kind} for ${laneOf(op)}`, error);
      if (op.kind === 'pickUpAgent') agentsStore.pickUpFailed(op.fromAgentId, op.input, error);
      if (op.kind === 'forkAgent') agentsStore.forkFailed(op.fromAgentId, op.agent.id, error);
      // Show what the server has, e.g. an item another device changed meanwhile.
      boardStores.reloadAll();
      tasksStore.reloadDetails();
    },
    onSaved: (op) => {
      if (op.kind === 'forkAgent') agentsStore.forkSaved(op.agent.id);
    },
  });
  const agentsStore = new AgentsStore(
    createHttpAgentGateway(http),
    {
      drafts: createLocalKeyedStorage('draft', z.string()),
      draftAttachments: createLocalKeyedStorage('draft-attachments', SavedAttachments),
      outbox: createLocalKeyedStorage('outbox', SavedMessage),
      seen: createLocalKeyedStorage('seen', SavedTimestamp),
    },
    // A message reopens a closed chat; a close still queued would undo that.
    (agentId) => {
      pendingWrites.dropCloseChat(agentId);
    },
  );
  // Messages to a fork a previous page left unfinished wait for it, from the first send on.
  for (const op of saveQueue.pendingOps()) {
    if (op.kind === 'forkAgent') agentsStore.awaitFork(op.agent.id);
  }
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
  const projectGateway = createHttpProjectGateway(http, machineRouter);
  const streamOptions = {
    // A 401 from any request returns the app to the login page, and a machine that can't be
    // reached shows as offline.
    onConnectFailed: (machine: MachineId | null) => {
      projectGateway.getMeta(machine).catch(() => undefined);
    },
    routes: machineRouter,
  };
  const connectChatActivity = createChatActivityStream(streamOptions);
  const projectsStore = new ProjectsStore(
    projectGateway,
    createLocalKeyedStorage('machine-projects', SavedMachineProjects, 'machine-workspaces'),
  );
  const machineGateway = createHttpMachineGateway(http);
  const machinesStore = new MachinesStore(machineGateway);
  const pairingStore = new PairingStore(machineGateway, machinesStore);
  const hubLinkStore = new HubLinkStore(createHttpHubLinkGateway(http));
  const pushStore = new PushStore(createHttpPushGateway(http), createBrowserPushDevice());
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
      void (machine === null
        ? settingsStore.load()
        : machineRouter.hubHolds(machine)
          ? settingsStore.loadHeld(machine)
          : settingsStore.loadMachine(machine)),
  });
  // Offline machines are skipped, so they never hold up the others. History and usage ask the
  // hub with `?machine=` for a machine whose data it holds; search finds its data in the hub's.
  const onlineMachines = () => [
    null,
    ...machinesStore.list.filter((m) => m.online).map((m) => m.id),
  ];
  const onlineInstances = () => [
    null,
    ...machinesStore.instances.filter((m) => m.online).map((m) => m.id),
  ];
  const historyStore = new HistoryStore(
    historyGateway,
    createLocalKeyedStorage('history', SavedHistorySearch),
    { machines: onlineMachines },
  );
  const searchStore = new SearchStore(
    createHttpSearchGateway(http, machineRouter),
    historyGateway,
    {
      machines: onlineInstances,
    },
  );
  const usageStore = new UsageStore(
    historyGateway,
    createLocalKeyedStorage('usage', SavedUsageInput),
    { machines: onlineMachines },
  );
  const taskGateway = createHttpTaskGateway(http, machineRouter);
  const boardSlotGateway = createHttpBoardSlotGateway(http);
  const pendingWrites = new PendingWrites(
    createLocalKeyedStorage('task-write', SavedTaskWrite),
    // The stores exist by the time `start` sends anything.
    (write) =>
      taskWriteSender(taskGateway, boardSlotGateway, {
        task: (task) => {
          tasksStore.applyTask(task);
        },
        merged: (task, merged) => {
          tasksStore.applyMerge(task, merged);
          // The server hands the slot over on its own board; a task of another machine sits
          // on this instance's.
          const machine = projectsStore.machineOf(task.projectId);
          if (machine !== null) {
            boardSlotsStore.handOver(
              { kind: 'task', id: merged.id, machine },
              { kind: 'task', id: task.id, machine },
            );
          }
        },
        agent: (agent) => {
          tasksStore.applyAgent(agent);
        },
        ask: (ask, machine) => {
          asksStore.upsert(ask, machine);
        },
        slots: (slots) => {
          boardSlotsStore.replace(slots);
        },
        machineOfAsk: (ask) => machineRouter.machineOf(ask.id),
      })(write),
    (write, error) => {
      console.error(`Dropped the ${write.kind} write`, error);
      if (write.kind === 'place' || write.kind === 'remove') void boardSlotsStore.load();
      if (write.kind === 'merge') tasksStore.mergeRefused(write.taskId, write.into, error);
    },
  );
  const asksStore = new AsksStore(pendingWrites);
  const tasksStore = new TasksStore({
    gateway: taskGateway,
    writes: pendingWrites,
    machineOf: (projectId) => projectsStore.machineOf(projectId),
    opened: createLocalKeyedStorage('opened', SavedTimestamp),
    cards: saveQueue,
  });
  const boardSlotsStore = new BoardSlotsStore(boardSlotGateway, pendingWrites);
  const textDrafts = new TextDrafts(createLocalKeyedStorage('task-draft', z.string()));
  const connectTaskFeed = createTaskFeedStream(streamOptions);
  const connectBoardEvents = createBoardEventStream(streamOptions);
  const layoutStore = new LayoutStore();
  const devicePrefsStore = new DevicePrefsStore(createLocalKeyedStorage('device', SavedDevicePref));
  const router = new Router(browserHistory);
  // A deploy restarts the server, so a reconnect is when a new build can appear.
  const appUpdate = watchAppUpdate();
  const realtime = new RealtimeSync(
    boardStores,
    agentsStore,
    // Of the project streams, only a machine's is checked.
    createEventSourceStreams({
      ...streamOptions,
      onConnectFailed: (machine) => {
        if (machine !== null) streamOptions.onConnectFailed(machine);
      },
    }),
    () => {
      saveQueue.retryNow();
      tasksStore.reloadDetails();
      void appUpdate.check();
    },
    {
      tasks: tasksStore,
      asks: asksStore,
      machineOf: (projectId) => projectsStore.machineOf(projectId),
    },
  );
  const stopWake = onWake(() => {
    saveQueue.retryNow();
    pendingWrites.retryNow();
    uploadsStore.retryFailed();
    if (authStore.state.kind === 'authenticated') void machinesStore.load();
  });

  setAuthStore(authStore);
  setBoardStores(boardStores);
  setAgentsStore(agentsStore);
  setChatActivityStore(chatActivityStore);
  setProjectsStore(projectsStore);
  setTasksStore(tasksStore);
  setAsksStore(asksStore);
  setBoardSlotsStore(boardSlotsStore);
  setTextDrafts(textDrafts);
  setSettingsStore(settingsStore);
  $effect(() => {
    projectsStore.links = settingsStore.settings.projectLinks;
  });
  $effect(() => {
    projectsStore.machineNames = Object.fromEntries(machinesStore.list.map((m) => [m.id, m.name]));
  });
  setAccountsStore(accountsStore);
  setCommandsStore(commandsStore);
  setGithubStore(githubStore);
  setLayoutStore(layoutStore);
  setMachinesStore(machinesStore);
  setPairingStore(pairingStore);
  setHubLinkStore(hubLinkStore);
  setPushStore(pushStore);
  setDevicePrefsStore(devicePrefsStore);
  setRouter(router);
  setHistoryStore(historyStore);
  setSearchStore(searchStore);
  setUsageStore(usageStore);
  setUploadsStore(uploadsStore);
  setFilesStores(new FilesStores(createHttpFileGateway(http, { routes: machineRouter })));
  setDiffStores(new DiffStores(createHttpDiffGateway(http)));
  setFoldersStore(new FoldersStore(projectGateway, projectsStore));
  void authStore.check();

  const signedIn = $derived(authStore.state.kind === 'authenticated');

  $effect(() => {
    if (!signedIn) return;
    untrack(() => {
      void projectsStore.load();
      void settingsStore.load();
      void machinesStore.load();
      void agentsStore.resume();
      void uploadsStore.resume();
      pendingWrites.start();
    });
  });

  // A startup that failed for lack of a server retries by itself.
  let failedStarts = 0;
  $effect(() => {
    const noSession = authStore.state.kind === 'failed';
    const noProjects = signedIn && projectsStore.loadState.kind === 'failed';
    if (signedIn && projectsStore.loadState.kind === 'ready') failedStarts = 0;
    if (!noSession && !noProjects) return;
    failedStarts += 1;
    return retryLater(() => {
      if (noSession) void authStore.check();
      else {
        void projectsStore.load();
        void settingsStore.load();
      }
    }, failedStarts);
  });

  // Only the project on screen streams events; the others refresh when shown again.
  $effect(() => {
    const id = signedIn ? projectsStore.activeId : null;
    untrack(() => {
      realtime.follow(id);
    });
  });

  // The hub's own feeds run while signed in, and connect again when the hub takes over a
  // machine's data, so their snapshots bring its tasks and chats.
  const hubFeeds = $derived(signedIn ? `held: ${machinesStore.held.join(' ')}` : null);

  // Every project's chat activity, for the navigation; each (re)connect sends all of it.
  $effect(() => {
    if (hubFeeds === null) return;
    const feed = connectChatActivity((chats, projects) => {
      chatActivityStore.replace(chats);
      projectsStore.applyListed(null, projects);
    });
    return () => {
      feed.close();
    };
  });

  // Every project's tasks and chats on this instance, and the board, for the side nav and board.
  $effect(() => {
    if (hubFeeds === null) return;
    const feed = connectTaskFeed({
      onOpen: () => {
        pendingWrites.retryNow();
      },
      onMessage: (message) => {
        tasksStore.applyFeed(message, null);
        asksStore.applyFeed(message, null);
      },
    });
    const board = connectBoardEvents({
      onOpen: () => {
        void boardSlotsStore.load();
      },
      onMessage: (event) => {
        boardSlotsStore.replace(event.slots);
      },
    });
    return () => {
      feed.close();
      board.close();
    };
  });

  // Other machines: their projects, settings and chat activity. Each loads on its own, so a
  // slow or offline machine never holds up this instance's. A machine whose data the hub holds
  // has none of its own: the hub's listings, feeds and paths carry it.
  const machineIds = $derived(machinesStore.instances.map((m) => m.id).join(' '));
  let seen = new Map<MachineId, MachineSeen>();
  /** An unsent message to an agent on `machine`'s computer, or one whose agent isn't known here. */
  const onComputer = (machine: MachineId) => (agentId: AgentId) => {
    const projectId = agentsStore.agents.get(agentId)?.projectId;
    return projectId === undefined || projectsStore.computerOf(projectId) === machine;
  };
  $effect(() => {
    const list = machinesStore.list;
    if (!signedIn || !machinesStore.attempted) return;
    untrack(() => {
      if (!machinesStore.loaded) {
        projectsStore.machinesSettled();
        return;
      }
      // First, so writes retried below go to the hub under the same ids.
      machineRouter.setHeld(machinesStore.held);
      settingsStore.setHeld(machinesStore.held);
      const changes = machineChanges(seen, list);
      projectsStore.setMachines(machinesStore.instances.map((m) => m.id));
      for (const id of [...changes.gone, ...changes.held]) {
        chatActivityStore.drop(id);
        tasksStore.drop(id);
        asksStore.drop(id);
      }
      if (changes.held.length > 0 && seen.size > 0) void projectsStore.load();
      const listings: Promise<void>[] = [];
      for (const id of changes.load) {
        listings.push(projectsStore.loadMachine(id));
        void settingsStore.loadMachine(id);
      }
      // A held machine's accounts and models are read on it, so only while it is online.
      for (const id of changes.held) {
        if (machinesStore.get(id)?.online) void settingsStore.loadHeld(id);
      }
      for (const machine of changes.back) {
        saveQueue.retryNow();
        uploadsStore.retryFailed();
        if (machine.mode === 'runner') {
          void settingsStore.loadHeld(machine.id);
          // The hub's streams stayed up while the machine was away, so nothing resynced.
          pendingWrites.retryNow();
          agentsStore.retryUnsent(onComputer(machine.id));
          for (const project of projectsStore.all.values()) {
            if (projectsStore.computerOf(project.id) === machine.id) agentsStore.resync(project.id);
          }
          tasksStore.reloadDetails();
        } else {
          agentsStore.retryUnsent((id) => machineRouter.machineOf(id) === machine.id);
        }
      }
      seen = new Map(list.map((m) => [m.id, m]));
      if (!projectsStore.settled) {
        void Promise.all(listings).then(() => {
          projectsStore.machinesSettled();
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
        connectChatActivity((chats, projects) => {
          chatActivityStore.replace(chats, id);
          projectsStore.applyListed(id, projects);
        }, id),
      );
    const taskFeeds = machineIds
      .split(' ')
      .filter((id) => id !== '')
      .map((id) =>
        connectTaskFeed(
          {
            onOpen: () => undefined,
            onMessage: (message) => {
              tasksStore.applyFeed(message, id);
              asksStore.applyFeed(message, id);
            },
          },
          id,
        ),
      );
    return () => {
      for (const feed of [...feeds, ...taskFeeds]) feed.close();
    };
  });

  // The list asks every machine whether it answers; while one doesn't, it is asked more often,
  // to notice its return, and while a move runs, to show its progress.
  $effect(() => {
    if (!signedIn) return;
    const offline = machinesStore.list.some((m) => !m.online);
    const every = machinesStore.moving
      ? MACHINE_POLL_MOVING_MS
      : offline
        ? MACHINE_POLL_OFFLINE_MS
        : MACHINE_POLL_MS;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void machinesStore.load();
    }, every);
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
    pendingWrites.dispose();
    router.dispose();
  });
</script>

{#if signedIn}
  <ShellPage />
{:else}
  <LoginPage />
{/if}
