<script lang="ts">
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import FolderCode from '@lucide/svelte/icons/folder-code';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import ListPlus from '@lucide/svelte/icons/list-plus';
  import MessageSquareX from '@lucide/svelte/icons/message-square-x';
  import Pin from '@lucide/svelte/icons/pin';
  import { TASK_TITLE_MAX, type ProjectColor } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { BoardDot } from '../../lib/core/boardNav.ts';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import DotMap from '../molecules/DotMap.svelte';
  import EditableTitle from '../molecules/EditableTitle.svelte';

  /**
   * The task view's header, one line across the chat and the context rail: key and title (click
   * to rename), which takes the room left; at the end, fixed in place, the board's dot map and the
   * rail toggle. A chat, which has no rail, shows "Make a task", "Close chat" and the pin there.
   * An open task shows Done there, which closes it at once, and a Files button before the rail toggle.
   * The task's other actions are in the rail. A sub-task starts with an up arrow to its parent.
   */
  interface Props {
    projectKey: string;
    color: ProjectColor;
    /** Null for a chat; '' while a new task has no number yet. */
    path: string | null;
    title: string;
    onRename: (title: string) => void;
    /** The board's dots, when this task or chat is pinned. */
    dots?: readonly (readonly BoardDot[])[] | null;
    dotLabel?: (index: number) => string;
    onDot?: (index: number) => void;
    /** A chat: whether it is pinned; null while it cannot be pinned (not known here yet). */
    pinned?: boolean | null;
    onPin?: (() => void) | undefined;
    /** A chat: makes it a task. */
    onMakeTask?: (() => void) | undefined;
    /** A chat: closes it. */
    onCloseChat?: (() => void) | undefined;
    /** Opens the project's files in the rail; absent where there is no rail. */
    onFiles?: (() => void) | undefined;
    /** An open task: closes it as done at once. */
    onDone?: (() => void) | undefined;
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
    dots = null,
    dotLabel = () => '',
    onDot = () => undefined,
    pinned = null,
    onPin,
    onMakeTask,
    onCloseChat,
    onFiles,
    onDone,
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
    {:else if dots}
      <DotMap rows={dots} labelOf={dotLabel} onGo={onDot} />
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
    {#if onDone}
      <Button variant="outline" onclick={onDone}>
        <Icon icon={CircleCheck} size={14} />
        Done
      </Button>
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
