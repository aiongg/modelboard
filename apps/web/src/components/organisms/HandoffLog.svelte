<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { handoffTitle } from '@modelboard/shared';
  import type { AgentId, TaskEventId, TaskHandoff } from '@modelboard/shared';
  import { formatDayTime } from '../../lib/core/history.ts';
  import Icon from '../atoms/Icon.svelte';
  import HandoffBody from '../molecules/HandoffBody.svelte';

  /** A task's handoffs, newest first; a row opens in place to read it whole. */
  interface Props {
    handoffs: readonly TaskHandoff[];
    /** Shows the chat that wrote one. */
    onOpenChat: (id: AgentId) => void;
  }

  let { handoffs, onOpenChat }: Props = $props();

  let openId = $state<TaskEventId | null>(null);
</script>

<ol class="log">
  {#each handoffs as handoff, index (handoff.id)}
    {@const open = openId === handoff.id}
    <li>
      <button
        type="button"
        class="row"
        aria-expanded={open}
        onclick={() => {
          openId = open ? null : handoff.id;
        }}
      >
        <span class="chevron" class:open><Icon icon={ChevronRight} size={14} /></span>
        <span class="text">
          <span class="title">{handoffTitle(handoff.data)}</span>
          <span class="when">{handoffs.length - index} · {formatDayTime(handoff.at)}</span>
        </span>
      </button>
      {#if open}
        <div class="body">
          <HandoffBody data={handoff.data} />
          {#if handoff.agentId !== null}
            {@const agentId = handoff.agentId}
            <button
              type="button"
              class="link"
              onclick={() => {
                onOpenChat(agentId);
              }}
            >
              Open the chat that wrote it
            </button>
          {/if}
        </div>
      {/if}
    </li>
  {/each}
</ol>

<style>
  .log {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: var(--space-2) var(--space-2) var(--space-6);
    overflow-y: auto;
    overscroll-behavior: contain;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    width: 100%;
    min-height: var(--touch-min, 0px);
    padding: var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-chat);
    text-align: left;
    cursor: pointer;
  }

  .row:hover {
    background: var(--color-surface-hover);
  }

  .chevron {
    display: flex;
    flex: none;
    margin-top: 0.25em;
    color: var(--color-ink-muted);
    transition: transform var(--duration-fast) var(--ease-out);
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .title {
    display: -webkit-box;
    overflow: hidden;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .when {
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .body {
    padding: 0 var(--space-2) var(--space-4);
    border-bottom: 1px solid var(--color-border);
    overflow-wrap: anywhere;
  }

  .link {
    min-height: var(--touch-min, 0px);
    margin-top: var(--space-2);
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-accent);
    font: inherit;
    font-size: var(--text-sm);
    cursor: pointer;
  }
</style>
