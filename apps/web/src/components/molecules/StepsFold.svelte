<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import type { AgentEntry, WorkflowProgress } from '@modelboard/shared';
  import type { Step } from '../../lib/core/transcript.ts';
  import Icon from '../atoms/Icon.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import ToolCallRow from './ToolCallRow.svelte';

  interface Props {
    label: string;
    steps: readonly Step[];
    pending: boolean;
    failed: boolean;
    /** The agent's turn is still running. */
    running: boolean;
    loadStepEntries?: ((toolUseId: string) => Promise<readonly AgentEntry[]>) | undefined;
    /** Opens a sub-agent run elsewhere (the context rail) instead of in place. */
    onOpenStep?: ((toolUseId: string) => void) | undefined;
    /** The picture a tool call shows; see `ToolCallRow`. */
    toolImage?: ((name: string, input: unknown) => string | null) | undefined;
    /** A running workflow's agents, by the tool call that started it; null when not running. */
    liveWorkflow?: ((toolUseId: string) => WorkflowProgress | null) | undefined;
  }

  let {
    label,
    steps,
    pending,
    failed,
    running,
    loadStepEntries,
    onOpenStep,
    toolImage,
    liveWorkflow,
  }: Props = $props();

  let expanded = $state(false);

  const toolUseIds = (list: readonly Step[]): string =>
    list
      .flatMap((s) =>
        s.kind === 'tool' ? [s.toolUseId, ...toolUseIds(s.children).split(' ')] : [],
      )
      .join(' ');
</script>

<div class="fold" data-fold-tool-use-ids={toolUseIds(steps)}>
  <button
    type="button"
    class="toggle"
    aria-expanded={expanded}
    onclick={() => {
      expanded = !expanded;
    }}
  >
    <span class="chevron" class:open={expanded}><Icon icon={ChevronRight} size={14} /></span>
    <span class="label">{label}</span>
    {#if pending && running}
      <Spinner size={11} label="Running" />
    {:else if failed}
      <span class="error" title="A step failed"><Icon icon={CircleAlert} size={13} /></span>
    {/if}
  </button>
  {#if expanded}
    <ul class="steps">
      {#each steps as step (step.id)}
        <ToolCallRow {step} {running} {loadStepEntries} {onOpenStep} {toolImage} {liveWorkflow} />
      {/each}
    </ul>
  {/if}
</div>

<style>
  .fold {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
  }

  .toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    max-width: 100%;
    min-height: 26px;
    padding: 0 var(--space-2) 0 var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .toggle:hover {
    background: var(--color-surface-hover);
    color: var(--color-ink);
  }

  .chevron {
    display: inline-flex;
    transition: rotate var(--duration-fast) var(--ease-out);
  }

  .chevron.open {
    rotate: 90deg;
  }

  .label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .error {
    display: inline-flex;
    color: var(--color-danger);
  }

  .steps {
    align-self: stretch;
    margin: 2px 0 0;
    padding: 0 0 0 var(--space-2);
    border-left: 1px solid var(--color-border);
    margin-left: 10px;
  }
</style>
