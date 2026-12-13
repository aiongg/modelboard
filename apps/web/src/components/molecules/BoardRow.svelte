<script lang="ts">
  import Star from '@lucide/svelte/icons/star';
  import type { Attachment } from 'svelte/attachments';
  import ActivityTime from '../atoms/ActivityTime.svelte';
  import Icon from '../atoms/Icon.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import TaskStatusIcon from '../atoms/TaskStatusIcon.svelte';
  import type { TaskTileView } from '../types.ts';

  /**
   * A pinned task or chat as a phone's board shows it: key, title, status, and one line of its
   * state (or a to-do's note, the stall, a chat's last activity).
   */
  interface Props {
    tile: TaskTileView;
    onOpen: () => void;
    /** A gesture on the row, e.g. a long press that unpins it. */
    gesture?: Attachment<HTMLElement> | undefined;
  }

  let { tile, onOpen, gesture }: Props = $props();

  const line = $derived.by((): { text: string; warning: boolean } | null => {
    if (tile.body !== '') return { text: tile.body, warning: false };
    if (tile.stall !== null) return { text: `Stalled: ${tile.stall}`, warning: true };
    if (tile.ref.kind === 'chat') {
      return { text: tile.age === null ? 'Chat' : `Chat · ${tile.age}`, warning: false };
    }
    return null;
  });
</script>

<button
  type="button"
  class="row"
  class:chat={tile.ref.kind === 'chat'}
  onclick={onOpen}
  {@attach gesture}
>
  <span class="head">
    <ProjectKey projectKey={tile.projectKey} color={tile.color} number={tile.number} />
    <span class="title" class:unread={tile.unread}>{tile.title}</span>
    {#if tile.starred}
      <span class="star" title="Starred"><Icon icon={Star} size={14} filled /></span>
    {/if}
    <ActivityTime at={tile.activityAt} />
    <TaskStatusIcon status={tile.status} unread={tile.unread} size={15} />
  </span>
  {#if line}
    <span class="line" class:warning={line.warning}>{line.text}</span>
  {/if}
</button>

<style>
  .row {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    min-height: 52px;
    padding: var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .row:hover {
    background: var(--color-surface-hover);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .unread {
    font-weight: var(--weight-medium);
  }

  .chat .title {
    color: var(--color-ink-muted);
  }

  .star {
    display: inline-flex;
    flex: none;
    color: var(--color-warning);
  }

  .line {
    min-width: 0;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .line.warning {
    color: var(--color-warning);
  }
</style>
