<script lang="ts">
  import type { ProjectColor } from '@modelboard/shared';

  interface Props {
    /** The project's key, e.g. `MB`. */
    projectKey: string;
    color: ProjectColor;
    /** The task's number; null for a chat, which shows the project key only. 0: not numbered yet. */
    number: number | null;
  }

  let { projectKey, color, number }: Props = $props();

  const text = $derived(
    number === null ? projectKey : `${projectKey}-${number === 0 ? '…' : String(number)}`,
  );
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
