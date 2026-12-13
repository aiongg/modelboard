<script lang="ts">
  import type { ProjectColor, TaskStatus } from '@modelboard/shared';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import TaskStatusIcon from '../atoms/TaskStatusIcon.svelte';

  interface Props {
    projectKey: string;
    color: ProjectColor;
    /** The task's number; null for a chat. */
    number: number | null;
    title: string;
    status: TaskStatus;
    unread?: boolean;
  }

  let { projectKey, color, number, title, status, unread = false }: Props = $props();
</script>

<div class="line">
  <ProjectKey {projectKey} {color} {number} />
  <h1 class="title">{title}</h1>
  <TaskStatusIcon {status} {unread} />
</div>

<style>
  .line {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    padding: 0 var(--space-3);
  }

  .title {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
