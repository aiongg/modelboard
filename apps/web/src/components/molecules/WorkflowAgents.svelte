<script lang="ts" module>
  /** Phases the owner folded or unfolded, by workflow and phase title, while the page is open. */
  const folds = new Map<string, boolean>();
</script>

<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { WorkflowProgress } from '@modelboard/shared';
  import { SvelteSet } from 'svelte/reactivity';
  import {
    agentCalls,
    agentTime,
    phaseStartsOpen,
    shortLabels,
    workflowGroups,
  } from '../../lib/core/workflow.ts';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    workflow: WorkflowProgress;
    /** Epoch ms, for the time working agents have run. */
    now: number;
    /** Names the run, so its phases stay folded the same wherever it shows. */
    id: string;
  }

  let { workflow, now, id }: Props = $props();

  const groups = $derived(
    workflowGroups(workflow).map((group) => ({
      ...group,
      labels: shortLabels(group.agents.map((a) => a.label)),
      done: group.agents.filter((a) => a.state === 'done').length,
    })),
  );
  type Group = (typeof groups)[number];

  /** Bumped on a fold so `isOpen` reads the plain map again. */
  let foldVersion = $state(0);
  /** Agents showing their result, by phase and position. */
  const expanded = new SvelteSet<string>();

  const foldKey = (title: string) => `${id}\u0000${title}`;
  const isOpen = (group: Group): boolean => {
    void foldVersion;
    if (group.title === null) return true;
    return folds.get(foldKey(group.title)) ?? phaseStartsOpen(group.agents);
  };
  const toggle = (group: Group) => {
    if (group.title === null) return;
    folds.set(foldKey(group.title), !isOpen(group));
    foldVersion++;
  };
</script>

<div class="agents">
  {#each groups as group, g (g)}
    {@const open = isOpen(group)}
    {#if group.title !== null}
      <button
        type="button"
        class="phase"
        aria-expanded={open}
        onclick={() => {
          toggle(group);
        }}
      >
        <span class="chevron" class:open><Icon icon={ChevronRight} size={12} /></span>
        <span class="title">{group.title}</span>
        <span class="count">{group.done}/{group.agents.length}</span>
      </button>
    {/if}
    {#if open}
      <ul>
        {#each group.agents as agent, i (i)}
          {@const key = `${g}:${i}`}
          {@const shown = agent.outcome !== null && expanded.has(key)}
          {@const calls = agentCalls(agent)}
          <li class:wide={shown}>
            <button
              type="button"
              class="agent"
              class:failed={agent.state === 'failed'}
              title={agent.label}
              aria-expanded={agent.outcome === null ? undefined : shown}
              disabled={agent.outcome === null}
              onclick={() => {
                if (shown) expanded.delete(key);
                else expanded.add(key);
              }}
            >
              <i class="box {agent.state}"></i>
              <span class="label">{group.labels[i]}</span>
              {#if calls !== ''}
                <span class="calls">{calls} ·</span>
              {/if}
              <span class="time">{agentTime(agent, now)}</span>
            </button>
            {#if shown}
              <p class="outcome" class:error={agent.state === 'failed'}>{agent.outcome}</p>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/each}
  {#if workflow.omitted > 0}
    <p class="more">{workflow.omitted} more not listed</p>
  {/if}
</div>

<style>
  .agents {
    display: flex;
    flex-direction: column;
  }

  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    column-gap: var(--space-2);
    margin: 0;
    padding: 0 0 var(--space-1);
    list-style: none;
  }

  li {
    min-width: 0;
    container-type: inline-size;
  }

  .wide {
    grid-column: 1 / -1;
  }

  .phase,
  .more {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    margin: 0;
    padding: var(--space-1) var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .phase {
    width: 100%;
    min-height: 28px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    font-weight: var(--weight-medium);
    text-align: left;
    cursor: pointer;
  }

  .phase:hover {
    background: var(--color-surface-hover);
  }

  .chevron {
    display: inline-flex;
    transition: rotate var(--duration-fast) var(--ease-out);
  }

  .chevron.open {
    rotate: 90deg;
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .count {
    flex: none;
    font-weight: var(--weight-regular);
    font-variant-numeric: tabular-nums;
  }

  .agent {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    width: 100%;
    min-height: 26px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .agent:disabled {
    cursor: default;
  }

  .agent:not(:disabled):hover {
    background: var(--color-surface-hover);
  }

  .label {
    flex: 1;
    min-width: 0;
    margin-left: var(--space-1);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .calls,
  .time {
    flex: none;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
  }

  /* Calls only where the label still has room beside them. */
  @container (max-width: 175px) {
    .calls {
      display: none;
    }
  }

  .failed .label,
  .failed .time {
    color: var(--color-danger);
  }

  .outcome {
    max-height: 12em;
    margin: 0 var(--space-2) var(--space-1) calc(2 * var(--space-2) + 8px);
    overflow: auto;
    color: var(--color-ink-muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .outcome.error {
    color: var(--color-danger);
  }

  .box {
    flex: none;
    width: 8px;
    height: 8px;
    border: 1px solid var(--color-border-strong);
    border-radius: 2px;
  }

  .working {
    border-color: var(--color-busy);
    background: var(--color-busy);
  }

  .done {
    border-color: var(--color-success);
    background: var(--color-success);
  }

  .failed .box {
    border-color: var(--color-danger);
    background: var(--color-danger);
  }
</style>
