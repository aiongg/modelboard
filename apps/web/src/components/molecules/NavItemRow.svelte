<script lang="ts">
  import Pin from '@lucide/svelte/icons/pin';
  import type { Attachment } from 'svelte/attachments';
  import ActivityTime from '../atoms/ActivityTime.svelte';
  import Icon from '../atoms/Icon.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import TaskStatusIcon from '../atoms/TaskStatusIcon.svelte';
  import type { NavItemView } from '../types.ts';

  interface Props {
    item: NavItemView;
    /** The task or chat on screen. */
    current?: boolean;
    onSelect: () => void;
    /** A gesture on the row: dragging it out onto the board, or a long press. */
    drag?: Attachment<HTMLElement> | undefined;
    /** Where a search matched, on a line of its own under the title. */
    snippet?: string | undefined;
    /** Finger-sized, for touch screens. */
    touch?: boolean;
  }

  let { item, current = false, onSelect, drag, snippet = '', touch = false }: Props = $props();
</script>

<button
  type="button"
  class="row"
  class:current
  class:touch
  class:chat={item.ref.kind === 'chat'}
  aria-current={current ? 'page' : undefined}
  onclick={onSelect}
  {@attach drag}
>
  <ProjectKey projectKey={item.projectKey} color={item.color} number={item.number} />
  <span class="title" class:unread={item.unread}>{item.title}</span>
  {#if item.pinned}
    <span class="pin" title="On the board"><Icon icon={Pin} size={12} /></span>
  {/if}
  <ActivityTime at={item.activityAt} />
  <TaskStatusIcon status={item.status} unread={item.unread} size={15} />
  {#if snippet !== ''}<span class="snippet">{snippet}</span>{/if}
</button>

<style>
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
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .row.touch {
    min-height: 44px;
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

  .chat .title {
    color: var(--color-ink-muted);
  }

  .unread {
    font-weight: var(--weight-medium);
  }

  .snippet {
    flex: 1 0 100%;
    min-width: 0;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pin {
    display: inline-flex;
    flex: none;
    color: var(--color-ink-muted);
  }
</style>
