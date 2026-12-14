<script lang="ts">
  import type { ProjectColor, TaskStatus } from '@modelboard/shared';
  import { TASK_STATUS_LABEL } from '../../lib/core/taskFeed.ts';
  import Markdown from '../atoms/Markdown.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import TaskStatusIcon from '../atoms/TaskStatusIcon.svelte';

  /** Another task (a sub-task, a dependency) previewed in the context rail. */
  interface Props {
    projectKey: string;
    color: ProjectColor;
    number: number;
    title: string;
    status: TaskStatus;
    /** Its last report. */
    state: string;
    /** Its brief, when known. */
    brief: string | null;
  }

  let { projectKey, color, number, title, status, state, brief }: Props = $props();
</script>

<div class="preview">
  <h3 class="title">
    <ProjectKey {projectKey} {color} {number} />
    <span>{title}</span>
  </h3>
  <p class="status">
    <TaskStatusIcon {status} size={14} />
    {TASK_STATUS_LABEL[status]}
  </p>
  {#if state}
    <div class="text"><Markdown source={state} /></div>
  {/if}
  {#if brief}
    <h4 class="label">Brief</h4>
    <div class="text"><Markdown source={brief} /></div>
  {/if}
</div>

<style>
  .preview {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    overflow-y: auto;
  }

  .title {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    margin: 0;
    font-size: var(--text-chat);
    font-weight: var(--weight-medium);
  }

  .status {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .text {
    font-size: var(--text-chat);
  }

  .label {
    margin: var(--space-2) 0 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
</style>
