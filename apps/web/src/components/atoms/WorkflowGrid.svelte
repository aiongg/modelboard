<script lang="ts">
  import type { WorkflowProgress } from '@modelboard/shared';
  import {
    GRID,
    gridLayout,
    gridRows,
    gridWidth,
    workflowCounts,
    workflowGroups,
  } from '../../lib/core/workflow.ts';

  interface Props {
    workflow: WorkflowProgress;
  }

  let { workflow }: Props = $props();

  let root = $state<HTMLElement>();
  let width = $state<number | null>(null);

  const groups = $derived(workflowGroups(workflow));
  const sizes = $derived(groups.map((group) => group.agents.length));
  const counts = $derived(workflowCounts(workflow));
  // The width it wants, set explicitly so the wrapped boxes never change the row's sizing;
  // the row shrinks it to what is free, and the boxes wrap to that. A "+N" for cut boxes
  // takes its room from the boxes, which only cuts more, so the layout settles at once.
  const wanted = $derived(gridWidth(sizes, gridRows(workflow.agents.length), GRID.box));
  const layout = $derived(gridLayout(sizes, width));

  $effect(() => {
    if (!root) return;
    const el = root;
    const observer = new ResizeObserver(() => {
      width = Math.floor(el.getBoundingClientRect().width);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  });
</script>

<span
  class="grid"
  role="img"
  aria-label="{counts.done} of {counts.total} agents done"
  style:width="{wanted}px"
  style:min-width="min({wanted}px, 40%)"
  style:--rows={layout.rows}
  style:--box="{layout.box}px"
>
  <span class="boxes" bind:this={root}>
    {#each groups as group, g (g)}
      {#if layout.shown[g]}
        <span class="phase">
          {#each group.agents.slice(0, layout.shown[g]) as agent, i (i)}
            <i class="box {agent.state}"></i>
          {/each}
        </span>
      {/if}
    {/each}
  </span>
  {#if layout.hidden > 0}
    <span class="more">+{layout.hidden}</span>
  {/if}
</span>

<style>
  /* Sizes match GRID in lib/core/workflow.ts. */
  .grid {
    display: inline-flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 4px;
    max-width: 60%;
  }

  .boxes {
    display: flex;
    flex: 1 1 0;
    align-items: center;
    gap: 5px;
    min-width: 0;
    overflow: hidden;
  }

  .phase {
    display: inline-grid;
    flex: none;
    grid-auto-flow: column;
    grid-template-rows: repeat(var(--rows), var(--box));
    gap: 2px;
  }

  .box {
    width: var(--box);
    height: var(--box);
    border: 1px solid var(--color-border-strong);
    border-radius: 2px;
  }

  .more {
    flex: none;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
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
