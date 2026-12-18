<script lang="ts">
  import type { WorkflowProgress } from '@modelboard/shared';
  import { agentMeta, workflowGroups } from '../../lib/core/workflow.ts';

  interface Props {
    workflow: WorkflowProgress;
    /** Epoch ms, for the time working agents have run. */
    now: number;
  }

  let { workflow, now }: Props = $props();

  const groups = $derived(workflowGroups(workflow));
</script>

<div class="agents">
  {#each groups as group, g (g)}
    {#if group.title !== null}
      <p class="phase">
        <span>{group.title}</span>
        <span class="count">
          {group.agents.filter((a) => a.state === 'done').length}/{group.agents.length}
        </span>
      </p>
    {/if}
    <ul>
      {#each group.agents as agent, i (i)}
        <li class="agent" class:failed={agent.state === 'failed'}>
          <i class="box {agent.state}"></i>
          <span class="text">
            <span class="label">{agent.label}</span>
            {#if agent.outcome !== null}
              <span class="outcome" title={agent.outcome}>{agent.outcome}</span>
            {/if}
          </span>
          <span class="meta">{agentMeta(agent, now)}</span>
        </li>
      {/each}
    </ul>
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
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .phase,
  .more {
    display: flex;
    justify-content: space-between;
    margin: 0;
    padding: var(--space-2) var(--space-2) 2px;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .phase {
    font-weight: var(--weight-medium);
  }

  .count {
    font-weight: var(--weight-regular);
    font-variant-numeric: tabular-nums;
  }

  .agent {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 28px;
    padding: 2px var(--space-2);
    font-size: var(--text-sm);
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .label,
  .outcome {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .outcome {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .failed .label,
  .failed .meta {
    color: var(--color-danger);
  }

  .meta {
    flex: none;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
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
