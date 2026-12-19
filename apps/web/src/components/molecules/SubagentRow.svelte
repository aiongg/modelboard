<script lang="ts">
  import type { AgentEntry, SubagentStep } from '@modelboard/shared';
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { subagentStats, subagentTitle } from '../../lib/core/subagent.ts';
  import { groupTranscript } from '../../lib/core/transcript.ts';
  import type { ToolStep } from '../../lib/core/transcript.ts';
  import Icon from '../atoms/Icon.svelte';
  import StatusIcon from '../atoms/StatusIcon.svelte';
  import AssistantText from './AssistantText.svelte';
  import ToolCallRow from './ToolCallRow.svelte';

  interface Props {
    step: ToolStep;
    subagent: SubagentStep;
    running: boolean;
    loadStepEntries: (toolUseId: string) => Promise<readonly AgentEntry[]>;
    /** Shows the run elsewhere (the context rail) instead of expanding it here. */
    onOpen?: ((toolUseId: string) => void) | undefined;
  }

  let { step, subagent, running, loadStepEntries, onOpen }: Props = $props();

  let expanded = $state(false);
  let entries = $state<readonly AgentEntry[] | null>(null);
  let failedToLoad = $state(false);

  const stats = $derived(subagentStats(subagent));
  const groups = $derived(entries === null ? [] : groupTranscript({ entries }));
  /** What the call's result says, when the run's own entries have no closing text. */
  const report = $derived(groups.some((g) => g.kind === 'text') ? null : step.result?.text);

  // Loads when opened, and again as the run grows (its step line changes). One request runs at
  // a time; if the run moved meanwhile, one more follows when it returns.
  const progress = $derived(`${subagent.toolCount}:${subagent.status}`);
  let inFlight = false;
  let loadedAt: string | null = null;
  let alive = true;

  const refresh = async (): Promise<void> => {
    if (inFlight) return;
    inFlight = true;
    try {
      while (alive && expanded && loadedAt !== progress) {
        const wanted = progress;
        try {
          entries = await loadStepEntries(step.toolUseId);
          failedToLoad = false;
        } catch {
          failedToLoad = true;
        }
        loadedAt = wanted;
      }
    } finally {
      inFlight = false;
    }
  };

  $effect(() => {
    if (expanded) void refresh();
  });
  $effect(() => () => {
    alive = false;
  });
</script>

<li class="step" class:failed={subagent.status === 'failed'} data-tool-use-id={step.toolUseId}>
  <button
    type="button"
    class="row"
    aria-expanded={onOpen ? undefined : expanded}
    onclick={() => {
      if (onOpen) onOpen(step.toolUseId);
      else expanded = !expanded;
    }}
  >
    <span class="chevron" class:open={expanded}><Icon icon={ChevronRight} size={12} /></span>
    <span class="kind"><Icon icon={Bot} size={13} /></span>
    <span class="name">{subagentTitle(subagent)}</span>
    <span class="summary">{subagent.description ?? ''}</span>
    <StatusIcon state={subagent.status === 'running' ? 'working' : 'done'} />
    {#if stats}<span class="stats">{stats}</span>{/if}
  </button>
  {#if expanded}
    <div class="details">
      {#if failedToLoad && entries === null}
        <p class="none">Couldn't load this run's steps.</p>
      {:else if entries === null}
        <p class="none">Loading…</p>
      {:else}
        {#each groups as group (group.id)}
          {#if group.kind === 'steps'}
            <ul class="steps">
              {#each group.steps as inner (inner.id)}
                <ToolCallRow
                  step={inner}
                  running={running && subagent.status === 'running'}
                  {loadStepEntries}
                />
              {/each}
            </ul>
          {:else if group.kind === 'workflow'}
            <ul class="steps">
              <ToolCallRow
                step={group.step}
                running={running && subagent.status === 'running'}
                {loadStepEntries}
              />
            </ul>
          {:else if group.kind === 'text'}
            <AssistantText text={group.text} />
          {/if}
        {/each}
        {#if report}<AssistantText text={report} />{/if}
        {#if groups.length === 0 && !report}
          <p class="none">{subagent.status === 'running' ? 'Running…' : 'No steps'}</p>
        {/if}
      {/if}
    </div>
  {/if}
</li>

<style>
  .step {
    list-style: none;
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

  .failed .name {
    color: var(--color-danger);
  }

  .summary {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .stats {
    flex: none;
    font-family: var(--font-mono);
  }

  .details {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 2px 0 var(--space-2) 10px;
    padding-left: var(--space-2);
    border-left: 1px solid var(--color-border);
  }

  .steps {
    margin: 0;
    padding: 0;
  }

  .none {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }
</style>
