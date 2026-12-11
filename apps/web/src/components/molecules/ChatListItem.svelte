<script lang="ts">
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import MessageSquareDashed from '@lucide/svelte/icons/message-square-dashed';
  import type { AgentStatus } from '@modelboard/shared';
  import type { AgentActivity } from '../../lib/core/agentStatus.ts';
  import Icon from '../atoms/Icon.svelte';
  import AgentStatusBadge from './AgentStatusBadge.svelte';

  interface Props {
    title: string;
    /** Time since the chat's last activity, e.g. "3 h ago". */
    elapsed: string;
    /** Message text that matched the search. */
    snippet: string | null;
    activity: AgentActivity;
    status: AgentStatus;
    turnStartedAt: string | null;
    /** The chat has no window on the board. */
    closed: boolean;
    /** Name of the chat's workspace, when the list mixes workspaces. */
    workspace?: string | undefined;
    /** Name the activity next to its icon. */
    showStatus?: boolean;
    /** Finger-sized two-line row: the title and time, then the activity and workspace. */
    large?: boolean;
    onSelect: () => void;
  }

  let {
    title,
    elapsed,
    snippet,
    activity,
    status,
    turnStartedAt,
    closed,
    workspace,
    showStatus = false,
    large = false,
    onSelect,
  }: Props = $props();

  const meta = $derived(
    [workspace, closed ? 'Closed' : undefined, large ? undefined : elapsed]
      .filter((s) => s !== undefined && s !== '')
      .join(' · '),
  );
</script>

<button type="button" class="row" class:closed class:large onclick={onSelect}>
  {#if !large}
    <span class="icon"><Icon icon={closed ? MessageSquareDashed : MessageSquare} size={16} /></span>
  {/if}
  <span class="text">
    <span class="head">
      <span class="title">{title}</span>
      {#if large}
        <span class="elapsed">{elapsed}</span>
      {:else if activity !== 'idle'}
        <AgentStatusBadge {activity} {status} {turnStartedAt} showLabel={showStatus} />
      {/if}
    </span>
    {#if large}
      <span class="sub">
        {#if activity !== 'idle'}
          <AgentStatusBadge {activity} {status} {turnStartedAt} showLabel />
        {/if}
        <span class="meta">{meta}</span>
      </span>
    {:else}
      <span class="meta">{meta}</span>
    {/if}
    {#if snippet}<span class="snippet">{snippet}</span>{/if}
  </span>
</button>

<style>
  .row {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    width: 100%;
    min-height: var(--touch-min, 0px);
    padding: var(--space-1) var(--space-3);
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    text-align: left;
    cursor: pointer;
  }

  .row:hover {
    background: var(--color-surface-hover);
  }

  .large {
    min-height: 64px;
    padding: var(--space-2) var(--space-4);
    border-radius: 0;
  }

  .large .text {
    gap: 2px;
  }

  .large .title {
    font-size: var(--text-md);
  }

  .elapsed {
    flex: none;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .sub {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .sub .meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .icon {
    display: inline-grid;
    padding-top: 2px;
    color: var(--color-ink-muted);
  }

  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 20px;
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .closed .title {
    color: var(--color-ink-muted);
  }

  .meta {
    line-height: 1.3;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .snippet {
    display: -webkit-box;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    line-clamp: 2;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }
</style>
