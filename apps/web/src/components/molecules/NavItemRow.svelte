<script lang="ts">
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import Pin from '@lucide/svelte/icons/pin';
  import SquareCheck from '@lucide/svelte/icons/square-check';
  import type { Attachment } from 'svelte/attachments';
  import Icon from '../atoms/Icon.svelte';
  import ActivityTime from '../atoms/ActivityTime.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import StatusIcon from '../atoms/StatusIcon.svelte';
  import { taskState } from '../../lib/core/statusState.ts';
  import type { NavItemView } from '../types.ts';

  interface Props {
    item: NavItemView;
    /** The task or chat on screen. */
    current?: boolean;
    onSelect: () => void;
    /** A gesture on the row: dragging it out onto the board. */
    drag?: Attachment<HTMLElement> | undefined;
    /** Where a search matched, on a line of its own under the title. */
    snippet?: string | undefined;
    /** Finger-sized, for touch screens. */
    touch?: boolean;
    /** Marks the row as a task or a chat, for lists that mix kinds. */
    showKind?: boolean;
  }

  let {
    item,
    current = false,
    onSelect,
    drag,
    snippet = '',
    touch = false,
    showKind = false,
  }: Props = $props();
</script>

<button
  type="button"
  class="row"
  class:current
  class:touch
  class:draggable={drag !== undefined}
  class:chat={item.ref.kind === 'chat'}
  aria-current={current ? 'page' : undefined}
  onclick={onSelect}
  {@attach drag}
>
  {#if showKind}
    {@const chat = item.ref.kind === 'chat'}
    <span
      class="kind"
      title={chat ? 'Chat' : 'Task'}
      role="img"
      aria-label={chat ? 'Chat' : 'Task'}
    >
      <Icon icon={chat ? MessageSquare : SquareCheck} size={14} />
    </span>
  {/if}
  <ProjectKey projectKey={item.projectKey} color={item.color} path={item.path} />
  <span class="title">{item.title}</span>
  {#if item.isNew}<span class="new">New</span>{/if}
  {#if item.machineName}<span class="machine">{item.machineName}</span>{/if}
  {#if item.pinned}
    <span class="pin" title="Pinned" role="img" aria-label="Pinned">
      <Icon icon={Pin} size={14} />
    </span>
  {/if}
  <ActivityTime at={item.activityAt} />
  <StatusIcon state={taskState(item.status)} />
  {#if snippet !== ''}<span class="snippet">{snippet}</span>{/if}
</button>

<style>
  .new {
    flex: none;
    padding: 0 var(--space-1);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--color-accent) 16%, transparent);
    color: var(--color-accent);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: 32px;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-chat);
    text-align: left;
    cursor: pointer;
  }

  .row.touch {
    min-height: 48px;
  }

  /* A long press lifts the row: no text selection or callout. */
  .row.draggable {
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
  }

  .row:hover {
    background: var(--color-surface-hover);
  }

  .row.current {
    background: var(--color-surface-active);
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .machine {
    flex: none;
    color: var(--color-ink-muted);
    font-size: var(--text-chat);
  }

  .chat .title {
    color: var(--color-ink-muted);
  }

  .kind,
  .pin {
    display: inline-flex;
    flex: none;
    color: var(--color-ink-muted);
  }

  .snippet {
    flex: 1 0 100%;
    min-width: 0;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-chat);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
