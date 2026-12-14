<script lang="ts">
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import Pin from '@lucide/svelte/icons/pin';
  import Star from '@lucide/svelte/icons/star';
  import type { Attachment } from 'svelte/attachments';
  import ActivityTime from '../atoms/ActivityTime.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import StatusIcon from '../atoms/StatusIcon.svelte';
  import type { TaskTileView } from '../types.ts';
  import { DRAG_IGNORE_ATTR } from '../../lib/actions/boardDrag.ts';
  import { taskState } from '../../lib/core/statusState.ts';

  /**
   * A task or chat pinned to the board: key, title, status, state (or a to-do's note) and a
   * footer. Chats are dashed and lighter. Its only button is the pin, which fades in on hover
   * and unpins.
   */
  interface Props {
    /** Null while what the slot holds is not known here. */
    tile: TaskTileView | null;
    /** Shown where a dragged tile would land, faded. */
    placeholder?: boolean;
    onOpen: () => void;
    onUnpin: () => void;
    /** Lets the tile be dragged to another slot. */
    drag?: Attachment<HTMLElement> | undefined;
  }

  let { tile, placeholder = false, onOpen, onUnpin, drag }: Props = $props();

  const footer = $derived.by(() => {
    if (!tile) return [];
    const parts: { text: string; tone?: 'warning'; icon?: boolean }[] = [];
    if (tile.startedAsChat) parts.push({ text: 'Started as a chat', icon: true });
    if (tile.stall !== null) parts.push({ text: `Stalled: ${tile.stall}`, tone: 'warning' });
    if (tile.subtasks > 0) {
      parts.push({ text: `${String(tile.subtasks)} sub-task${tile.subtasks === 1 ? '' : 's'}` });
    }
    return parts;
  });
</script>

<div
  class="tile"
  class:chat={tile?.ref.kind === 'chat'}
  class:missing={tile === null}
  class:placeholder
  {@attach drag}
>
  <button type="button" class="open" onclick={onOpen}>
    {#if tile}
      <span class="top">
        <ProjectKey projectKey={tile.projectKey} color={tile.color} number={tile.number} />
        {#if tile.ref.kind === 'chat'}
          <span class="kind"><Icon icon={MessageSquare} size={12} />Chat</span>
        {/if}
        {#if tile.machineName}<span class="machine">{tile.machineName}</span>{/if}
        <span class="marks">
          <ActivityTime at={tile.activityAt} />
          {#if tile.starred}
            <span class="star" title="Starred"><Icon icon={Star} size={14} filled /></span>
          {/if}
          <StatusIcon state={taskState(tile.status)} />
        </span>
      </span>
      <span class="title">{tile.title}</span>
      {#if tile.body !== ''}
        <span class="body">{tile.body}</span>
      {/if}
      {#if footer.length > 0}
        <span class="foot">
          {#each footer as part, i (part.text)}
            {#if i > 0}<span class="sep" aria-hidden="true">·</span>{/if}
            <span class="part" class:warning={part.tone === 'warning'}>
              {#if part.icon}<Icon icon={MessageSquare} size={12} />{/if}{part.text}
            </span>
          {/each}
        </span>
      {/if}
    {:else}
      <span class="body">Not loaded</span>
    {/if}
  </button>
  <span class="pin" {...{ [DRAG_IGNORE_ATTR]: '' }}>
    <IconButton icon={Pin} label="Unpin from the board" size="sm" filled onclick={onUnpin} />
  </span>
</div>

<style>
  .machine {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .tile {
    position: relative;
    width: 100%;
    height: 100%;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
    box-shadow: var(--shadow-panel);
    transition:
      border-color var(--duration-fast) var(--ease-out),
      opacity var(--duration-fast) var(--ease-out);
  }

  .tile:hover {
    border-color: var(--color-border-strong);
  }

  .tile.chat {
    border-style: dashed;
    border-color: var(--color-border-strong);
    background: transparent;
    box-shadow: none;
  }

  .tile.chat .title {
    color: var(--color-ink-muted);
  }

  .tile.missing {
    border-style: dashed;
    box-shadow: none;
  }

  .tile.placeholder {
    border-style: dashed;
    border-color: var(--color-accent);
    background: var(--color-accent-soft);
    box-shadow: none;
  }

  .tile.placeholder > * {
    opacity: 0.35;
  }

  .open {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    width: 100%;
    height: 100%;
    padding: var(--space-3);
    overflow: hidden;
    border: 0;
    border-radius: inherit;
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .open:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }

  .top {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--control-size-sm);
    margin: calc(var(--space-1) * -1) 0;
  }

  .kind {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .marks {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    margin-left: auto;
    transition: opacity var(--duration-fast) var(--ease-out);
  }

  .star {
    display: inline-flex;
    color: var(--color-warning);
  }

  .title {
    display: -webkit-box;
    flex: none;
    overflow: hidden;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    line-height: 1.35;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .body {
    display: -webkit-box;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    line-height: 1.45;
    white-space: pre-line;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 7;
    line-clamp: 7;
  }

  .foot {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    margin-top: auto;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    white-space: nowrap;
  }

  .part {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .part.warning {
    color: var(--color-warning);
  }

  .pin {
    position: absolute;
    top: var(--space-2);
    right: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--duration-fast) var(--ease-out);
  }

  .tile:hover .pin,
  .tile:focus-within .pin {
    opacity: 1;
    pointer-events: auto;
  }

  .tile:hover .marks,
  .tile:focus-within .marks {
    opacity: 0;
  }

  .tile.placeholder .pin {
    display: none;
  }

  @media (hover: none) {
    .pin {
      display: none;
    }
  }
</style>
