<script lang="ts">
  import type { WorkflowProgress } from '@modelboard/shared';
  import { gridRows, workflowCounts, workflowGroups } from '../../lib/core/workflow.ts';

  interface Props {
    workflow: WorkflowProgress;
  }

  let { workflow }: Props = $props();

  const groups = $derived(workflowGroups(workflow));
  const rows = $derived(gridRows(workflow.agents.length));
  const counts = $derived(workflowCounts(workflow));
</script>

<span
  class="grid"
  role="img"
  aria-label="{counts.done} of {counts.total} agents done"
  style:--rows={rows}
>
  {#each groups as group, g (g)}
    <span class="phase">
      {#each group.agents as agent, i (i)}
        <i class="box {agent.state}"></i>
      {/each}
    </span>
  {/each}
</span>

<style>
  .grid {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 5px;
  }

  .phase {
    display: inline-grid;
    grid-auto-flow: column;
    grid-template-rows: repeat(var(--rows), 8px);
    gap: 2px;
  }

  .box {
    width: 8px;
    height: 8px;
    border: 1px solid var(--color-border-strong);
    border-radius: 2px;
  }

  .working {
    border-color: var(--color-busy);
    background: var(--color-busy);
    animation: pulse 1.4s var(--ease-out) infinite;
  }

  .done {
    border-color: var(--color-success);
    background: var(--color-success);
  }

  .failed {
    border-color: var(--color-danger);
    background: var(--color-danger);
  }

  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .working {
      animation: none;
    }
  }
</style>
