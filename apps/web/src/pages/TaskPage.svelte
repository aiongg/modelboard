<script lang="ts">
  import Pin from '@lucide/svelte/icons/pin';
  import { isTaskUnread, type TaskId } from '@modelboard/shared';
  import { untrack, type Snippet } from 'svelte';
  import IconButton from '../components/atoms/IconButton.svelte';
  import Markdown from '../components/atoms/Markdown.svelte';
  import TaskTitleLine from '../components/molecules/TaskTitleLine.svelte';
  import { toggleSide } from '../lib/core/shellLayout.ts';
  import {
    getBoardSlotsStore,
    getDevicePrefsStore,
    getProjectsStore,
    getRouter,
    getTasksStore,
  } from '../lib/state/context.ts';
  import { navKey } from '../lib/state/tasksStore.svelte.ts';
  import type { SetPageChrome } from './pageChrome.ts';
  import { RailNav } from './railNav.svelte.ts';
  import SessionChat from './SessionChat.svelte';
  import TaskRail from './TaskRail.svelte';
  import { TaskNavViews } from './taskNavViews.ts';

  /**
   * A task's view: header, its live session's chat, the context rail. A first version the task
   * view and context rail tracks build on.
   */
  interface Props {
    taskId: TaskId;
    /** The context rail's toggle, for the header's end. */
    railToggle: Snippet;
    onChrome: SetPageChrome;
  }

  let { taskId, railToggle, onChrome }: Props = $props();

  const tasks = getTasksStore();
  const router = getRouter();
  const projects = getProjectsStore();
  const slots = getBoardSlotsStore();
  const devicePrefs = getDevicePrefsStore();
  const views = new TaskNavViews(tasks, projects, slots);
  /** What the context rail shows; the chat opens cards, files, steps and sessions with `railNav.open`. */
  const railNav = new RailNav(() => {
    devicePrefs.setShell(toggleSide(devicePrefs.shell, 'rail', false));
  });

  /**
   * The card the owner came for (a search hit opens `/t/:id?card=<id>`): the rail shows it. The
   * context rail takes it from here as its target.
   */
  const railCardId = $derived(new URLSearchParams(router.search).get('card'));

  const task = $derived(tasks.task(taskId));
  const project = $derived(task ? projects.all.get(task.projectId) : undefined);
  const session = $derived(tasks.liveSession(taskId));
  const brief = $derived(tasks.brief(taskId));
  const ref = $derived(task ? views.refOfTask(task) : null);
  const pinned = $derived(ref !== null && slots.isPinned(ref));

  $effect(() => {
    const id = taskId;
    untrack(() => {
      tasks.markOpened(navKey('task', id));
    });
  });

  // Opening the task reads its report.
  $effect(() => {
    if (task && isTaskUnread(task)) {
      untrack(() => {
        tasks.markSeen(taskId);
      });
    }
  });

  $effect(() => {
    onChrome({ header, rail });
    return () => {
      onChrome({});
    };
  });
</script>

{#snippet header()}
  {#if task && project}
    <TaskTitleLine
      projectKey={project.key}
      color={project.color}
      number={task.number}
      title={task.title}
      status={tasks.status(task)}
    />
  {:else}
    <span class="line-placeholder"></span>
  {/if}
  <div class="end">
    {#if ref}
      <IconButton
        icon={Pin}
        label={pinned ? 'Unpin from the board' : 'Pin to the board'}
        size="sm"
        filled={pinned}
        active={pinned}
        aria-pressed={pinned}
        onclick={() => {
          if (pinned) slots.remove(ref);
          else slots.pin(ref);
        }}
      />
    {/if}
    {@render railToggle()}
  </div>
{/snippet}

{#snippet rail()}
  <div class="rail-target" data-card-target={railCardId}>
    <TaskRail {taskId} nav={railNav} />
  </div>
{/snippet}

<svelte:head>
  <title>{task ? `${task.title} · Modelboard` : 'Modelboard'}</title>
</svelte:head>

{#if !task}
  <p class="center muted">{tasks.loaded() ? 'This task is not open here.' : 'Loading…'}</p>
{:else if session}
  {#key session.id}
    <SessionChat projectId={session.projectId} agentId={session.id} />
  {/key}
{:else}
  <div class="todo">
    {#if brief}<Markdown source={brief.text} />{/if}
    <p class="muted">No session yet.</p>
  </div>
{/if}

<style>
  .rail-target {
    display: contents;
  }

  .end {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-left: auto;
    padding-right: var(--space-2);
  }

  .line-placeholder {
    flex: 1;
  }

  .todo {
    max-width: 720px;
    margin: 0 auto;
    padding: var(--space-5) var(--space-4);
  }

  .muted {
    color: var(--color-ink-muted);
  }

  .center {
    margin: var(--space-6) auto;
    text-align: center;
  }
</style>
