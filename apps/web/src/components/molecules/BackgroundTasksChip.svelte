<script lang="ts">
  import Activity from '@lucide/svelte/icons/activity';
  import Bot from '@lucide/svelte/icons/bot';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import Cog from '@lucide/svelte/icons/cog';
  import LayoutGrid from '@lucide/svelte/icons/layout-grid';
  import Terminal from '@lucide/svelte/icons/terminal';
  import {
    type ChipRow,
    chipSummary,
    durationLabel,
    taskElapsed,
    taskLabel,
    taskProgress,
  } from '../../lib/core/backgroundTasks.ts';
  import { workflowCounts, workflowLine } from '../../lib/core/workflow.ts';
  import Icon from '../atoms/Icon.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import WorkflowGrid from '../atoms/WorkflowGrid.svelte';
  import WorkflowAgents from './WorkflowAgents.svelte';

  interface Props {
    /** Running tasks first, then at most one finished workflow. */
    rows: readonly ChipRow[];
    /** Called for a row that has a tool call; the list collapses after. */
    onOpenStep: (toolUseId: string) => void;
  }

  let { rows, onOpenStep }: Props = $props();

  const TICK_MS = 5_000;
  const ICONS = { agent: Bot, shell: Terminal, monitor: Activity, other: Cog } as const;

  let open = $state(false);
  let now = $state(Date.now());
  let root = $state<HTMLElement>();
  const running = $derived(rows.filter((row) => row.outcome === 'running'));
  // While anything runs the chip sums up the running work; the finished workflow is a list row.
  const summary = $derived(chipSummary(running.length > 0 ? running : rows));
  const iconOf = (row: ChipRow) =>
    row.outcome === 'done'
      ? CircleCheck
      : row.outcome === 'failed'
        ? CircleX
        : row.workflow
          ? LayoutGrid
          : ICONS[row.kind];
  const progressOf = (row: ChipRow) =>
    row.workflow ? workflowLine(row.workflow) : taskProgress(row);
  const timeOf = (row: ChipRow, now: number) =>
    row.outcome === 'running'
      ? taskElapsed(row.startedAt, now)
      : row.durationMs === null
        ? ''
        : durationLabel(row.durationMs);

  $effect(() => {
    if (running.length === 0) return;
    const timer = setInterval(() => {
      now = Date.now();
    }, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  });

  $effect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (root && event.target instanceof Node && !root.contains(event.target)) open = false;
    };
    document.addEventListener('pointerdown', outside, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
    };
  });
</script>

{#if rows.length > 0}
  <div class="wrap" bind:this={root}>
    {#if open}
      <ul class="list">
        {#each rows as row (row.taskId)}
          {@const toolUseId = row.toolUseId}
          <li>
            <button
              type="button"
              class="row"
              disabled={toolUseId === null}
              onclick={() => {
                if (toolUseId === null) return;
                open = false;
                onOpenStep(toolUseId);
              }}
            >
              <span class="icon" data-outcome={row.outcome}>
                <Icon icon={iconOf(row)} size={14} />
              </span>
              <span class="text">
                <span class="desc">{taskLabel(row)}</span>
                {#if progressOf(row) !== ''}
                  <span class="progress">{progressOf(row)}</span>
                {/if}
              </span>
              <span class="time">{timeOf(row, now)}</span>
            </button>
            {#if row.workflow}
              <WorkflowAgents workflow={row.workflow} {now} id={row.toolUseId ?? row.taskId} />
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    <button
      type="button"
      class="chip"
      aria-expanded={open}
      onclick={() => {
        open = !open;
        now = Date.now();
      }}
    >
      {#if running.length > 0}
        <Spinner size={11} label="Running" />
      {/if}
      {#if summary}
        {@const workflow = summary.task.workflow}
        <span class="icon" data-outcome={summary.task.outcome}>
          <Icon icon={iconOf(summary.task)} size={13} />
        </span>
        <!-- A few letters of the name stay beside a wide workflow grid. -->
        <span class="label" style:min-width="min({Math.min(summary.label.length, 6)}ch, 20%)">
          {summary.label}
        </span>
        {#if workflow && workflow.agents.length > 0}
          {@const counts = workflowCounts(workflow)}
          <WorkflowGrid {workflow} />
          <span class="more">{counts.done}/{counts.total}</span>
        {/if}
        {#if summary.more > 0}
          <span class="more">+{summary.more}</span>
        {:else if summary.task.outcome === 'running'}
          <span class="time">{taskElapsed(summary.task.startedAt, now)}</span>
        {/if}
      {/if}
    </button>
  </div>
{/if}

<style>
  .wrap {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1);
    padding: 0 var(--space-1);
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    max-width: 100%;
    min-height: 28px;
    padding: 0 var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-pill);
    background: var(--color-surface-hover);
    color: var(--color-ink-muted);
    white-space: nowrap;
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .chip > :global(svg),
  .icon {
    flex: none;
  }

  .icon {
    display: inline-flex;
  }

  .icon[data-outcome='done'] {
    color: var(--color-success);
  }

  .icon[data-outcome='failed'] {
    color: var(--color-danger);
  }

  .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .more,
  .time {
    flex: none;
    color: var(--color-ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .list {
    align-self: stretch;
    max-height: min(50dvh, 360px);
    margin: 0;
    padding: var(--space-1);
    overflow-y: auto;
    list-style: none;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: 32px;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .row:disabled {
    cursor: default;
  }

  .row:not(:disabled):hover {
    background: var(--color-surface-hover);
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .desc,
  .progress {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .progress {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }
</style>
