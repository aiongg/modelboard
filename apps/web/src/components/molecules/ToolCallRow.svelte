<script lang="ts">
  import type { AgentEntry, WorkflowProgress } from '@modelboard/shared';
  import Brain from '@lucide/svelte/icons/brain';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import Wrench from '@lucide/svelte/icons/wrench';
  import { toolInputSummary } from '../../lib/core/toolSummary.ts';
  import { toolLabel } from '../../lib/core/toolLabel.ts';
  import { workflowCounts } from '../../lib/core/workflow.ts';
  import type { Step } from '../../lib/core/transcript.ts';
  import Icon from '../atoms/Icon.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import WorkflowGrid from '../atoms/WorkflowGrid.svelte';
  import ImageLightbox from './ImageLightbox.svelte';
  import SubagentRow from './SubagentRow.svelte';
  import ToolCallRow from './ToolCallRow.svelte';
  import WorkflowAgents from './WorkflowAgents.svelte';

  interface Props {
    step: Step;
    /** The agent's turn is still running, so a call without a result is in progress. */
    running: boolean;
    loadStepEntries?: ((toolUseId: string) => Promise<readonly AgentEntry[]>) | undefined;
    /** Opens a sub-agent run elsewhere (the context rail) instead of in place. */
    onOpenStep?: ((toolUseId: string) => void) | undefined;
    /** The picture a call shows, e.g. the image file Read opened; null for a call with none. */
    toolImage?: ((name: string, input: unknown) => string | null) | undefined;
    /** A running workflow's agents, by the tool call that started it; null when not running. */
    liveWorkflow?: ((toolUseId: string) => WorkflowProgress | null) | undefined;
  }

  let { step, running, loadStepEntries, onOpenStep, toolImage, liveWorkflow }: Props = $props();

  let enlarged = $state(false);
  let failedUrl = $state<string | null>(null);
  const image = $derived.by(() => {
    if (step.kind !== 'tool' || !toolImage || step.result === null || step.result.isError) {
      return null;
    }
    const url = toolImage(step.name, step.input);
    return url === failedUrl ? null : url;
  });

  /** Longest result shown; the rest is cut so huge outputs don't stall the page. */
  const MAX_RESULT = 6000;

  let expanded = $state(false);

  const workflow = $derived(
    step.kind === 'tool' ? (step.workflow ?? liveWorkflow?.(step.toolUseId) ?? null) : null,
  );
  const workflowCount = $derived(workflow ? workflowCounts(workflow) : null);

  const summary = $derived(step.kind === 'tool' ? toolInputSummary(step.name, step.input) : '');
  const failed = $derived(step.kind === 'tool' && step.result?.isError === true);
  const inProgress = $derived(step.kind === 'tool' && step.result === null && running);
  const inputText = $derived(
    step.kind === 'tool' ? JSON.stringify(step.input ?? null, null, 2) : '',
  );
  const resultText = $derived.by(() => {
    if (step.kind !== 'tool' || !step.result) return null;
    const { text } = step.result;
    return text.length > MAX_RESULT
      ? `${text.slice(0, MAX_RESULT)}\n… ${text.length - MAX_RESULT} more characters`
      : text;
  });
</script>

{#if step.kind === 'tool' && step.subagent && loadStepEntries}
  <SubagentRow {step} subagent={step.subagent} {running} {loadStepEntries} onOpen={onOpenStep} />
{:else}
  <li
    class="step"
    class:failed
    data-tool-use-id={step.kind === 'tool' ? step.toolUseId : undefined}
  >
    <button
      type="button"
      class="row"
      aria-expanded={expanded}
      onclick={() => {
        expanded = !expanded;
      }}
    >
      <span class="chevron" class:open={expanded}><Icon icon={ChevronRight} size={12} /></span>
      <span class="kind"><Icon icon={step.kind === 'tool' ? Wrench : Brain} size={13} /></span>
      <span class="name" title={step.kind === 'tool' ? step.name : undefined}>
        {step.kind === 'tool' ? toolLabel(step.name) : 'Thinking'}
      </span>
      <span class="summary">{step.kind === 'tool' ? summary : step.text}</span>
      {#if workflow && workflowCount && workflow.agents.length > 0}
        <WorkflowGrid {workflow} />
        <span class="count">{workflowCount.done}/{workflowCount.total}</span>
      {/if}
      {#if inProgress || (workflow !== null && step.kind === 'tool' && step.workflow === null)}
        <Spinner size={11} label="Running" />
      {:else if failed}
        <span class="error-icon" title="Failed"><Icon icon={CircleAlert} size={13} /></span>
      {/if}
    </button>
    {#if expanded}
      <div class="details">
        {#if step.kind === 'thinking'}
          <p class="thinking">{step.text}</p>
        {:else}
          {#if workflow}
            <WorkflowAgents {workflow} now={Date.now()} id={step.toolUseId} />
          {/if}
          <p class="label">Input</p>
          <pre class="code">{inputText}</pre>
          <p class="label">{failed ? 'Error' : 'Result'}</p>
          {#if resultText !== null}
            <pre class="code" class:error={failed}>{resultText || '(empty)'}</pre>
          {:else}
            <p class="none">{running ? 'Running…' : 'No result'}</p>
          {/if}
        {/if}
      </div>
    {/if}
    {#if image !== null}
      <button
        type="button"
        class="thumb"
        aria-label="Show the image"
        onclick={() => {
          enlarged = true;
        }}
      >
        <img
          src={image}
          alt=""
          loading="lazy"
          decoding="async"
          onerror={() => {
            failedUrl = image;
          }}
        />
      </button>
      <ImageLightbox
        images={[{ url: image, title: summary }]}
        index={enlarged ? 0 : null}
        onClose={() => {
          enlarged = false;
        }}
      />
    {/if}
    {#if step.kind === 'tool' && step.children.length > 0}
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
  </li>
{/if}

<style>
  .step {
    list-style: none;
  }

  .thumb {
    display: block;
    width: 72px;
    height: 72px;
    margin: var(--space-1) 0 var(--space-1) var(--space-5);
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-hover);
    cursor: zoom-in;
  }

  .thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    width: 100%;
    min-height: 26px;
    padding: 0 var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    text-align: left;
    cursor: pointer;
  }

  .row:hover {
    background: var(--color-surface-hover);
  }

  .chevron {
    display: inline-flex;
    transition: rotate var(--duration-fast) var(--ease-out);
  }

  .chevron.open {
    rotate: 90deg;
  }

  .kind {
    display: inline-flex;
    opacity: 0.7;
  }

  .name {
    flex: none;
    color: var(--color-ink);
    font-weight: var(--weight-medium);
  }

  .summary {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-family: var(--font-mono);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .failed > .row .name,
  .error-icon {
    color: var(--color-danger);
  }

  .error-icon {
    display: inline-flex;
  }

  .details {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 2px 0 var(--space-2) 22px;
  }

  .label {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: calc(var(--text-xs) - 0.125rem);
    font-weight: var(--weight-medium);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .code {
    max-height: 240px;
    margin: 0;
    overflow: auto;
    padding: var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-code-bg);
    font-family: var(--font-mono);
    font-size: calc(var(--text-xs) - 0.125rem);
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .code.error {
    border-color: color-mix(in srgb, var(--color-danger) 40%, transparent);
    background: var(--color-danger-soft);
  }

  .none,
  .thinking {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    line-height: 1.5;
    white-space: pre-wrap;
  }

  .children {
    margin: 0 0 0 14px;
    padding: 0 0 0 var(--space-2);
    border-left: 1px solid var(--color-border);
  }
</style>
