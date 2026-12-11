<script lang="ts">
  import Folder from '@lucide/svelte/icons/folder';
  import { activityLabel, type AgentActivity } from '../../lib/core/agentStatus.ts';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    name: string;
    /** `~/…` path. */
    path: string;
    open: boolean;
    /** The workspace shown now. */
    current?: boolean;
    /** The most urgent activity among its chats, shown as a dot. */
    activity?: AgentActivity;
    /** Name of the other machine the workspace lives on. */
    machine?: string | null;
    offline?: boolean;
    onSelect: () => void;
  }

  let {
    name,
    path,
    open,
    current = false,
    activity = 'idle',
    machine = null,
    offline = false,
    onSelect,
  }: Props = $props();

  const activityText = $derived(activityLabel(activity, 'running'));
  const where = $derived(machine === null ? null : `${machine}${offline ? ' (offline)' : ''}`);
</script>

<button
  type="button"
  class="row"
  class:current
  aria-current={current ? 'true' : undefined}
  onclick={onSelect}
>
  <span class="icon">
    <Icon icon={Folder} size={16} />
    {#if activity !== 'idle'}
      <span class="dot {activity}" title={activityText}></span>
      <span class="visually-hidden">{activityText}</span>
    {/if}
  </span>
  <span class="text">
    <span class="name">{name}</span>
    <span class="path">
      {#if where !== null}<span class="machine" class:offline>{where}</span>{/if}{path}
    </span>
  </span>
  {#if open && !current}<span class="open" title="Open as a tab">Open</span>{/if}
</button>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    min-height: max(36px, var(--touch-min, 0px));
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

  .current,
  .current:hover {
    background: var(--color-accent-soft);
  }

  .current .icon,
  .current .name {
    color: var(--color-accent);
  }

  .icon {
    position: relative;
    display: inline-grid;
    color: var(--color-ink-muted);
  }

  /* A halo of the surface colour keeps the dot apart from the icon, also on the current row. */
  .dot {
    position: absolute;
    top: -3px;
    right: -4px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--color-surface);
  }

  .waiting {
    background: var(--color-warning);
  }

  .error {
    background: var(--color-danger);
  }

  .unread {
    background: var(--color-success);
  }

  /* A ring: in progress, nothing to do yet; and unlike a filled dot it stays apart from the
     accent-coloured icon of the current row. */
  .working {
    border: 2px solid var(--color-busy);
    background: var(--color-surface);
  }

  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }

  .name,
  .path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .path {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .machine {
    font-weight: var(--weight-medium);
  }

  .machine::after {
    content: ' · ';
    color: var(--color-ink-muted);
    font-weight: var(--weight-regular);
  }

  .machine.offline {
    color: var(--color-danger);
  }

  .open {
    flex: none;
    padding: 1px var(--space-2);
    border-radius: var(--radius-pill);
    background: var(--color-accent-soft);
    color: var(--color-accent);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }
</style>
