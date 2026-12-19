<script lang="ts">
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleStop from '@lucide/svelte/icons/circle-stop';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import type { AgentEntry, WorkflowProgress } from '@modelboard/shared';
  import { durationLabel } from '../../lib/core/backgroundTasks.ts';
  import { toolInputSummary } from '../../lib/core/toolSummary.ts';
  import type { ToolStep } from '../../lib/core/transcript.ts';
  import {
    WORKFLOW_TOOL,
    workflowCounts,
    workflowDuration,
    workflowLine,
    workflowOutcome,
  } from '../../lib/core/workflow.ts';
  import Icon from '../atoms/Icon.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import WorkflowGrid from '../atoms/WorkflowGrid.svelte';
  import ToolCallRow from './ToolCallRow.svelte';
  import WorkflowAgents from './WorkflowAgents.svelte';

  interface Props {
    step: ToolStep;
    /** The agent's turn is still running. */
    running: boolean;
    loadStepEntries?: ((toolUseId: string) => Promise<readonly AgentEntry[]>) | undefined;
    onOpenStep?: ((toolUseId: string) => void) | undefined;
    toolImage?: ((name: string, input: unknown) => string | null) | undefined;
    /** A running workflow's agents, by the tool call that started it; null when not running. */
    liveWorkflow?: ((toolUseId: string) => WorkflowProgress | null) | undefined;
  }

  let { step, running, loadStepEntries, onOpenStep, toolImage, liveWorkflow }: Props = $props();

  const TICK_MS = 5_000;
  const MARKS = { done: CircleCheck, failed: CircleX, stopped: CircleStop } as const;
  const TITLES = {
    running: 'Running',
    done: 'Done',
    failed: 'Failed',
    stopped: 'Stopped',
  } as const;

  let open = $state(false);
  let now = $state(Date.now());

  const live = $derived(step.workflow === null ? (liveWorkflow?.(step.toolUseId) ?? null) : null);
  const workflow = $derived(step.workflow ?? live);
  const outcome = $derived(workflowOutcome(step, live, running));
  const counts = $derived(workflow ? workflowCounts(workflow) : null);
  const label = $derived(toolInputSummary(WORKFLOW_TOOL, step.input) || WORKFLOW_TOOL);
  /** "315 of 480 done · 2,140 tool calls · ran 18m", over the agent list. */
  const line = $derived.by(() => {
    if (!workflow) return '';
    const ms = outcome === 'running' || !step.workflow ? null : workflowDuration(step.workflow);
    return [workflowLine(workflow), ms === null ? '' : `ran ${durationLabel(ms)}`]
      .filter((part) => part !== '')
      .join(' · ');
  });
  const error = $derived(step.result?.isError === true ? step.result.text : null);

  // Working agents' times tick while their list is open.
  $effect(() => {
    if (!open || outcome !== 'running') return;
    const timer = setInterval(() => {
      now = Date.now();
    }, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  });
</script>

<div class="workflow" data-tool-use-id={step.toolUseId}>
  <button
    type="button"
    class="card"
    aria-expanded={open}
    onclick={() => {
      open = !open;
      now = Date.now();
    }}
  >
    {#if outcome === 'running'}
      <Spinner size={11} label="Running" />
    {:else}
      <span class="mark" data-outcome={outcome} title={TITLES[outcome]}>
        <Icon icon={MARKS[outcome]} size={14} />
      </span>
    {/if}
    <!-- A few letters of the name stay beside a wide workflow grid. -->
    <span class="label" style:min-width="min({Math.min(label.length, 6)}ch, 20%)">{label}</span>
    {#if workflow && counts && workflow.agents.length > 0}
      <WorkflowGrid {workflow} />
      <span class="meta">{counts.done}/{counts.total}</span>
    {/if}
  </button>
  {#if open}
    <div class="details">
      {#if workflow}
        <p class="line">{TITLES[outcome]} · {line}</p>
        <WorkflowAgents {workflow} {now} id={step.toolUseId} />
      {:else if error === null}
        <p class="none">{outcome === 'running' ? 'Starting…' : 'No agents reported'}</p>
      {/if}
      {#if error !== null}
        <pre class="error">{error}</pre>
      {/if}
      {#if step.children.length > 0}
        <ul class="children">
          {#each step.children as child (child.id)}
            <ToolCallRow
              step={child}
              {running}
              {loadStepEntries}
              {onOpenStep}
              {toolImage}
              {liveWorkflow}
            />
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</div>

<style>
  .workflow {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1);
    min-width: 0;
    max-width: 100%;
  }

  .card {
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

  .card:hover {
    color: var(--color-ink);
  }

  .card > :global(svg),
  .mark {
    flex: none;
  }

  .mark {
    display: inline-flex;
  }

  .mark[data-outcome='done'] {
    color: var(--color-success);
  }

  .mark[data-outcome='failed'] {
    color: var(--color-danger);
  }

  .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    flex: none;
    color: var(--color-ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .details {
    align-self: stretch;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-1);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
  }

  .line,
  .none {
    margin: 0;
    padding: var(--space-1) var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .error {
    max-height: 240px;
    margin: 0;
    overflow: auto;
    padding: var(--space-2);
    border: 1px solid color-mix(in srgb, var(--color-danger) 40%, transparent);
    border-radius: var(--radius-sm);
    background: var(--color-danger-soft);
    font-family: var(--font-mono);
    font-size: calc(var(--text-xs) - 0.125rem);
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .children {
    margin: 0;
    padding: 0;
  }
</style>
