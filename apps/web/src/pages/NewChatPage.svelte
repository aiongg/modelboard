<script lang="ts">
  import { taskPath as taskPathOf, type ProjectId, type TaskId } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import NewChatScreen from '../components/organisms/NewChatScreen.svelte';
  import type {
    NewChatFolderView,
    NewChatTaskView,
    ProjectOptionView,
  } from '../components/types.ts';
  import { newChatPath, parseNewChatSearch, taskPath } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getDevicePrefsStore,
    getBoardSlotsStore,
    getBoardStores,
    getMachinesStore,
    getProjectsStore,
    getRouter,
    getSettingsStore,
    getProjectFoldersStore,
    getTasksStore,
    getTextDrafts,
  } from '../lib/state/context.ts';
  import {
    NEW_CHAT_SCREEN_CONFIG_KEY,
    NEW_CHAT_SCREEN_DRAFT_KEY,
  } from '../lib/state/textDrafts.svelte.ts';
  import { createdOutsideGroup, revealProject } from '../lib/core/newItemNotice.ts';
  import { navKey } from '../lib/state/tasksStore.svelte.ts';
  import {
    parseChatConfig,
    saveTodo,
    screenAccount,
    screenFolder,
    serializeChatConfig,
    startFromScreen,
    type ChatConfig,
  } from './newChat.ts';
  import { offlineNote } from './agentChat.ts';
  import type { SetPageChrome } from './pageChrome.ts';
  import { TaskNavViews } from './taskNavViews.ts';

  interface Props {
    onChrome: SetPageChrome;
    /** Small screens: sheets with finger-sized rows. */
    compact?: boolean;
    /** Opens the folder browser; `onOpened` gets the project the chosen folder is. */
    onOpenFolder: (onOpened: (id: ProjectId) => void) => void;
  }

  let { onChrome, compact = false, onOpenFolder }: Props = $props();

  const router = getRouter();
  const projects = getProjectsStore();
  const tasks = getTasksStore();
  const boards = getBoardStores();
  const agents = getAgentsStore();
  const settings = getSettingsStore();
  const offline = offlineNote(getMachinesStore());
  const slots = getBoardSlotsStore();
  const drafts = getTextDrafts();
  const devicePrefs = getDevicePrefsStore();
  const projectFolders = getProjectFoldersStore();
  const views = new TaskNavViews(tasks, projects, slots);

  $effect(() => {
    onChrome({ header });
    return () => {
      onChrome({});
    };
  });

  const choice = $derived(parseNewChatSearch(router.search));
  const projectId = $derived(
    choice.project !== null && projects.all.has(choice.project)
      ? projects.primaryOf(choice.project)
      : (projects.shown[0]?.id ?? null),
  );
  const projectView = $derived<ProjectOptionView | null>(
    views.projectOptions().find((p) => p.id === projectId) ?? null,
  );
  const projectOptions = $derived(views.projectOptions());

  const taskOptions = $derived.by<NewChatTaskView[]>(() => {
    const project = projectId === null ? undefined : projects.all.get(projectId);
    if (!project) return [];
    const members = new Set(projects.membersOf(project.id));
    return tasks.open
      .filter((t) => members.has(t.projectId) && t.parentId === null)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((t) => ({
        id: t.id,
        projectKey: project.key,
        color: project.color,
        path: taskPathOf(t),
        title: t.title,
      }));
  });
  const task = $derived<TaskId | 'new' | ''>(
    choice.task === 'new' || taskOptions.some((t) => t.id === choice.task) ? choice.task : '',
  );

  // The folder the chat or new task starts in; the URL keeps it, so the machine chosen survives a
  // reload. A chat on an open task runs where the task lives.
  const chosenFolder = $derived(
    projectId === null ? null : screenFolder(projects, projectId, choice.project),
  );
  const folder = $derived(
    task !== 'new' && task !== '' ? (tasks.task(task)?.projectId ?? null) : chosenFolder,
  );
  // Every folder of the project; only the open task's while one is chosen.
  const folderOptions = $derived<NewChatFolderView[]>(
    (projectId === null
      ? []
      : task !== 'new' && task !== ''
        ? [folder]
        : projects.membersOf(projectId)
    ).flatMap((id) => {
      const p = id === null ? undefined : projects.all.get(id);
      return p
        ? [
            {
              id: p.id,
              path: projects.pathOf(p),
              machine: projects.machineLabel(projects.computerOf(p.id)),
            },
          ]
        : [];
    }),
  );

  // The machine's defaults until the user picks a model or effort; the pick is kept with the draft.
  const computer = $derived(folder === null ? null : projects.computerOf(folder));
  const machineSettings = $derived(settings.of(computer));
  const config = $derived<ChatConfig>(
    parseChatConfig(drafts.get(NEW_CHAT_SCREEN_CONFIG_KEY)) ?? {
      model: machineSettings.settings.defaultModel,
      effort: machineSettings.settings.defaultEffort,
    },
  );

  // The machine's default account until the user picks one there; another machine's folder
  // starts from that machine's default.
  const account = $derived(screenAccount(config.account, computer, machineSettings));

  function configure(patch: Partial<ChatConfig>) {
    drafts.set(NEW_CHAT_SCREEN_CONFIG_KEY, serializeChatConfig({ ...config, ...patch }));
  }

  // A folder on another machine lists that machine's accounts, read again in case its active
  // account changed, and drops the account picked on the last one.
  $effect(() => {
    if (folder === null) return;
    const machine = computer;
    untrack(() => {
      void settings.refreshAccounts(machine);
      if (config.account !== undefined && config.account.machine !== machine) {
        configure({ account: undefined });
      }
    });
  });

  function clearDraft() {
    drafts.set(NEW_CHAT_SCREEN_DRAFT_KEY, '');
    drafts.set(NEW_CHAT_SCREEN_CONFIG_KEY, '');
  }

  // The chosen project's board is wanted by the chat that starts.
  $effect(() => {
    const id = folder;
    if (id !== null) {
      untrack(() => {
        boards.get(id).ensureLoaded();
      });
    }
  });

  const show = (next: { project?: ProjectId | null; task?: TaskId | 'new' | '' }) => {
    router.navigate(
      newChatPath({
        project: next.project ?? chosenFolder,
        task: next.task ?? '',
        slot: choice.slot,
      }),
      { replace: true },
    );
  };

  /**
   * A task or chat made in a project the nav's group does not show: marks it "New" and offers
   * to show it.
   */
  function noteCreated(key: string, project: ProjectId) {
    const primary = projects.primaryOf(project);
    const view = projectFolders.view;
    if (!createdOutsideGroup(view, devicePrefs.navGroup, primary)) return;
    devicePrefs.markFresh(key);
    tasks.notify(
      `Created in ${projects.displayOf(primary)?.key ?? 'another project'}`,
      'Show',
      () => {
        const { group, open } = revealProject(view, primary);
        devicePrefs.setNavGroup(group);
        for (const row of open) devicePrefs.setNavNodeOpen(row, true);
      },
    );
  }

  function send(text: string): boolean {
    if (folder === null || text.trim() === '') return false;
    const target = startFromScreen(
      {
        boards,
        tasks,
        agents,
        slots,
        onCreated: (key) => {
          noteCreated(key, folder);
        },
      },
      { folder, task, slot: choice.slot },
      text,
      { model: config.model, effort: config.effort, account },
    );
    // The top "+" starts the next chat in the project this one started in.
    devicePrefs.noteChatStarted(projects.primaryOf(folder));
    clearDraft();
    router.navigate(target, { replace: true });
    return true;
  }

  function saveAsTodo(text: string): boolean {
    if (folder === null || task !== 'new' || text.trim() === '') return false;
    const id = saveTodo({ tasks, slots }, folder, text, choice.slot);
    noteCreated(navKey('task', id), folder);
    clearDraft();
    router.navigate(taskPath(id), { replace: true });
    return true;
  }
</script>

{#snippet header()}
  <h1 class="title">New chat</h1>
{/snippet}

<svelte:head>
  <title>New chat · Modelboard</title>
</svelte:head>

<NewChatScreen
  project={projectView}
  projects={projectOptions}
  {task}
  tasks={taskOptions}
  draft={drafts.get(NEW_CHAT_SCREEN_DRAFT_KEY)}
  onDraft={(text: string) => {
    drafts.set(NEW_CHAT_SCREEN_DRAFT_KEY, text);
  }}
  model={config.model}
  effort={config.effort}
  models={machineSettings.models}
  modelsBlocked={offline(computer)}
  onConfigure={configure}
  {account}
  accounts={settings.pickerAccounts(
    computer,
    computer === null ? 'this computer' : (projects.machineLabel(computer) ?? 'another machine'),
  )}
  onAccount={(name: string | null) => {
    configure({ account: name === null ? undefined : { machine: computer, name } });
  }}
  onSend={send}
  onSaveTodo={saveAsTodo}
  onProject={(id: ProjectId) => {
    show({ project: id, task: '' });
  }}
  onTask={(next: TaskId | 'new' | '') => {
    show({ task: next });
  }}
  folders={folderOptions}
  {folder}
  folderFixed={task !== 'new' && task !== ''}
  onFolder={(id: ProjectId) => {
    show({ project: id, task });
  }}
  onAddFolder={() => {
    onOpenFolder((id: ProjectId) => {
      // The folder joins the project, as combining folders in the settings does.
      if (projectId !== null && !projects.membersOf(projectId).includes(id)) {
        void settings.update({ projectLinks: { [id]: projectId } });
      }
      show({ project: id, task });
    });
  }}
  onOpenFolder={() => {
    onOpenFolder((id: ProjectId) => {
      show({ project: id, task: '' });
    });
  }}
  {compact}
/>

<style>
  .title {
    margin: 0;
    padding: 0 var(--space-4);
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }
</style>
