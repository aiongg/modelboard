<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import {
    taskPath as taskPathOf,
    type MockupItem,
    type NoteItem,
    type TaskId,
  } from '@modelboard/shared';
  import IconButton from '../components/atoms/IconButton.svelte';
  import ProjectKey from '../components/atoms/ProjectKey.svelte';
  import TaskTree from '../components/molecules/TaskTree.svelte';
  import { taskPath } from '../lib/routing/routes.ts';
  import { getProjectsStore, getRouter, getTasksStore } from '../lib/state/context.ts';
  import { RailNav, withMockups } from './railNav.svelte.ts';
  import TaskRail from './TaskRail.svelte';

  /**
   * Another task opened in the context rail: its own full rail under a header that is a small
   * tree (its direct parent, then the task), with one back arrow to what was shown before.
   */
  interface Props {
    taskId: TaskId;
    onBack: () => void;
    /** Shows a mockup or note card large over the task view. */
    onLarge: (card: MockupItem | NoteItem) => void;
    compact?: boolean;
  }

  let { taskId, onBack, onLarge, compact = false }: Props = $props();

  const tasks = getTasksStore();
  const projects = getProjectsStore();
  const router = getRouter();
  // What this task's own rail opens (cards, files, deeper tasks) stays in memory here.
  const nav = withMockups(
    new RailNav(() => undefined),
    (id) => tasks.detail(taskId)?.cards.find((c) => c.id === id),
    (card) => {
      onLarge(card);
    },
  );

  const task = $derived(tasks.task(taskId));
  const project = $derived(task ? projects.displayOf(task.projectId) : undefined);
  const parent = $derived(task?.parentId ? tasks.task(task.parentId) : undefined);
  const parentProject = $derived(parent ? projects.displayOf(parent.projectId) : undefined);
</script>

<div class="sub">
  <div class="head" class:compact>
    <IconButton icon={ArrowLeft} label="Back in the rail" size="sm" onclick={onBack} />
    {#if task && project}
      {#snippet line()}
        <button
          type="button"
          class="open"
          onclick={() => {
            router.navigate(taskPath(taskId));
          }}
        >
          <ProjectKey
            projectKey={projects.taskKeyOf(task.projectId) ?? project.key}
            color={project.color}
            path={taskPathOf(task)}
          />
          <span class="title">{task.title}</span>
        </button>
      {/snippet}
      {#if parent && parentProject}
        <TaskTree
          {compact}
          parent={{
            projectKey: projects.taskKeyOf(parent.projectId) ?? parentProject.key,
            color: parentProject.color,
            path: taskPathOf(parent),
            title: parent.title,
            onOpen: () => {
              router.navigate(taskPath(parent.id));
            },
          }}
          child={line}
        />
      {:else}
        <div class="single">{@render line()}</div>
      {/if}
    {:else}
      <span class="single muted">Task</span>
    {/if}
  </div>
  <div class="body">
    {#key taskId}
      <TaskRail {taskId} {nav} shownChat={null} {onLarge} {compact} />
    {/key}
  </div>
</div>

<style>
  .sub {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  .head {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    padding: 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
  }

  .head.compact {
    --touch-min: 48px;
  }

  .single {
    display: flex;
    flex: 1;
    align-items: center;
    min-width: 0;
    min-height: max(40px, var(--touch-min, 0px));
  }

  .muted {
    color: var(--color-ink-muted);
  }

  .open {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
</style>
