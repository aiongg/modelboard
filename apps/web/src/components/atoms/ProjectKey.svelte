<script lang="ts">
  import type { ProjectColor } from '@modelboard/shared';

  interface Props {
    /** The project's key, e.g. `MB`. */
    projectKey: string;
    color: ProjectColor;
    /** The task's path after the project key; null for a chat, which shows the project key only. '': not numbered yet. */
    path: string | null;
  }

  let { projectKey, color, path }: Props = $props();

  const text = $derived(path === null ? projectKey : `${projectKey}-${path === '' ? '…' : path}`);
</script>

<span class="key" style:--project="var(--project-{color})">{text}</span>

<style>
  .key {
    flex: none;
    color: var(--project);
    font-family: var(--font-mono);
    font-size: 0.92em;
    font-weight: var(--weight-medium);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
</style>
