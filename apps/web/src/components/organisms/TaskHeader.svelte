<script lang="ts">
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import FolderCode from '@lucide/svelte/icons/folder-code';
  import ListPlus from '@lucide/svelte/icons/list-plus';
  import MessageSquareX from '@lucide/svelte/icons/message-square-x';
  import Pin from '@lucide/svelte/icons/pin';
  import { TASK_TITLE_MAX, type ProjectColor } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { NavItemView } from '../types.ts';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import EditableTitle from '../molecules/EditableTitle.svelte';
  import PinnedMenu from '../molecules/PinnedMenu.svelte';

  /**
   * The task view's header, one line across the chat and the context rail: key and title (click
   * to rename), which takes the room left; at the end, fixed in place, the Pinned button (the board's pinned
   * items, while any are), a Files button and the rail toggle. A chat, which has no rail, shows "Make a task", "Close chat" and the pin there.
   * The task's actions are in the rail. A sub-task starts with an up arrow to its parent.
   */
  interface Props {
    projectKey: string;
    color: ProjectColor;
    /** Null for a chat; '' while a new task has no number yet. */
    path: string | null;
    title: string;
    onRename: (title: string) => void;
    /** The board's pinned tasks and chats, in board order. */
    pinnedItems?: readonly NavItemView[];
    /** `NavItemView.id` of this task or chat. */
    currentId?: string | null;
    onPinned?: (item: NavItemView) => void;
    /** Opens the Board page; absent where there is none. */
    onBoard?: (() => void) | undefined;
    /** A chat: whether it is pinned; null while it cannot be pinned (not known here yet). */
    pinned?: boolean | null;
    onPin?: (() => void) | undefined;
    /** A chat: makes it a task. */
    onMakeTask?: (() => void) | undefined;
    /** A chat: closes it. */
    onCloseChat?: (() => void) | undefined;
    /** Opens the project's files in the rail; absent where there is no rail. */
    onFiles?: (() => void) | undefined;
    railToggle?: Snippet | undefined;
    /** A sub-task: the arrow to its direct parent; `label` names the parent. */
    up?: { readonly label: string; readonly onOpen: () => void } | null;
    /** Small screens: "Make a task" as an icon. */
    compact?: boolean;
  }

  let {
    projectKey,
    color,
    path,
    title,
    onRename,
    pinnedItems = [],
    currentId = null,
    onPinned = () => undefined,
    onBoard,
    pinned = null,
    onPin,
    onMakeTask,
    onCloseChat,
    onFiles,
    railToggle,
    up = null,
    compact = false,
  }: Props = $props();
</script>

<div class="header" class:compact>
  <div class="start" class:compact class:up={up !== null}>
    {#if up}
      <IconButton icon={ArrowUp} label={up.label} title={up.label} size="sm" onclick={up.onOpen} />
    {/if}
    <ProjectKey {projectKey} {color} {path} />
    <h1 class="title">
      <EditableTitle
        {title}
        {onRename}
        label={path === null ? 'Chat title' : 'Task title'}
        maxLength={TASK_TITLE_MAX}
        size="md"
      />
    </h1>
  </div>
  <div class="end">
    {#if onMakeTask && compact}
      <IconButton icon={ListPlus} label="Make a task" size="sm" onclick={onMakeTask} />
    {:else if onMakeTask}
      <Button variant="outline" onclick={onMakeTask}>
        <Icon icon={ListPlus} size={14} />
        Make a task
      </Button>
    {:else if pinnedItems.length > 0}
      <PinnedMenu items={pinnedItems} {currentId} onSelect={onPinned} {onBoard} touch={compact} />
    {/if}
    {#if onCloseChat}
      <IconButton icon={MessageSquareX} label="Close chat" size="sm" onclick={onCloseChat} />
    {/if}
    {#if pinned !== null && onPin}
      <IconButton
        icon={Pin}
        label={pinned ? 'Unpin from the board' : 'Pin to the board'}
        size="sm"
        filled={pinned}
        active={pinned}
        aria-pressed={pinned}
        onclick={onPin}
      />
    {/if}
    {#if onFiles}
      <IconButton icon={FolderCode} label="Files" size="sm" onclick={onFiles} />
    {/if}
    {@render railToggle?.()}
  </div>
</div>

<style>
  .header.compact {
    --touch-min: 48px;
  }

  .header {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-3);
    min-width: 0;
    height: 100%;
  }

  .start {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    padding: 0 var(--space-3);
  }

  /* A phone's back button comes first; the title runs up to the rail toggle. */
  .start.compact {
    padding: 0 0 0 var(--space-1);
  }

  /* The arrow's own padding stands in for the start's. */
  .start.up:not(.compact) {
    padding-left: var(--space-1);
  }

  .header.compact {
    gap: var(--space-1);
  }

  .title {
    display: flex;
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .end {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    padding-right: var(--space-2);
  }
</style>
