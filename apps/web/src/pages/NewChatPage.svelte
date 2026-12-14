<script lang="ts">
  import {
    TASK_TITLE_MAX,
    taskPath as taskPathOf,
    type ProjectId,
    type TaskId,
  } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import NewChatScreen from '../components/organisms/NewChatScreen.svelte';
  import type { NewChatTaskView, ProjectOptionView } from '../components/types.ts';
  import {
    chatViewPath,
    newChatPath,
    parseNewChatSearch,
    taskChatPath,
    taskPath,
  } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardSlotsStore,
    getBoardStores,
    getProjectsStore,
    getRouter,
    getSettingsStore,
    getTasksStore,
    getTextDrafts,
  } from '../lib/state/context.ts';
  import { NEW_CHAT_SCREEN_DRAFT_KEY } from '../lib/state/textDrafts.svelte.ts';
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
  const slots = getBoardSlotsStore();
  const drafts = getTextDrafts();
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
      ? choice.project
      : (projects.recent[0]?.id ?? null),
  );
  const projectView = $derived<ProjectOptionView | null>(
    views.projectOptions().find((p) => p.id === projectId) ?? null,
  );
  const projectOptions = $derived(views.projectOptions());

  const taskOptions = $derived.by<NewChatTaskView[]>(() => {
    const project = projectId === null ? undefined : projects.all.get(projectId);
    if (!project) return [];
    return tasks.open
      .filter((t) => t.projectId === project.id && t.parentId === null)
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

  // The chosen project's board is wanted by the chat that starts.
  $effect(() => {
    const id = projectId;
    if (id !== null) {
      untrack(() => {
        boards.get(id).ensureLoaded();
      });
    }
  });

  const show = (next: { project?: ProjectId | null; task?: TaskId | 'new' | '' }) => {
    router.navigate(
      newChatPath({
        project: next.project ?? projectId,
        task: next.task ?? '',
        slot: choice.slot,
      }),
      { replace: true },
    );
  };

  /** A task's title from its first message: the first line, cut to length. */
  const titleOf = (text: string): string =>
    (text.split('\n').find((line) => line.trim() !== '') ?? 'New task')
      .trim()
      .slice(0, TASK_TITLE_MAX);

  function send(text: string): boolean {
    if (projectId === null || text.trim() === '') return false;
    const machine = projects.machineOf(projectId);
    let target: string;
    if (task === '') {
      const id = boards.get(projectId).createChat(settings.of(machine).settings);
      agents.send(id, text);
      if (choice.slot !== null) slots.place({ kind: 'chat', id, machine }, choice.slot);
      target = chatViewPath(id);
    } else if (task === 'new') {
      const id = tasks.create(projectId, titleOf(text));
      tasks.start(id, undefined, text);
      if (choice.slot !== null) slots.place({ kind: 'task', id, machine }, choice.slot);
      target = taskPath(id);
    } else {
      target = taskChatPath(task, tasks.start(task, undefined, text));
    }
    drafts.set(NEW_CHAT_SCREEN_DRAFT_KEY, '');
    router.navigate(target, { replace: true });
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
  onSend={send}
  onProject={(id: ProjectId) => {
    show({ project: id, task: '' });
  }}
  onTask={(next: TaskId | 'new' | '') => {
    show({ task: next });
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
