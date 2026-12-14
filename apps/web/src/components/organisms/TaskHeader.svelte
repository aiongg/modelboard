<script lang="ts">
  import ListPlus from '@lucide/svelte/icons/list-plus';
  import MessageSquareX from '@lucide/svelte/icons/message-square-x';
  import Pin from '@lucide/svelte/icons/pin';
  import { TASK_TITLE_MAX, type ProjectColor, type TaskStatus } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { BoardDot } from '../../lib/core/boardNav.ts';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import StatusIcon from '../atoms/StatusIcon.svelte';
  import { taskState } from '../../lib/core/statusState.ts';
  import DotMap from '../molecules/DotMap.svelte';
  import OverflowMenu from '../molecules/OverflowMenu.svelte';
  import type { MenuRow } from '../types.ts';
  import EditableTitle from '../molecules/EditableTitle.svelte';

  /**
   * The task view's header, one line across the chat and the context rail: key, title (click to
   * rename), status; at the end, fixed in place, the board's dot map (or "Make a task" and
   * "Close chat" on a chat), the pin and the rail toggle.
   */
  interface Props {
    projectKey: string;
    color: ProjectColor;
    /** Null for a chat; 0 while a new task has no number yet. */
    number: number | null;
    title: string;
    status: TaskStatus;
    onRename: (title: string) => void;
    /** The board's dots, when this task or chat is pinned. */
    dots?: readonly (readonly BoardDot[])[] | null;
    dotLabel?: (index: number) => string;
    onDot?: (index: number) => void;
    /** Null: it cannot be pinned (not known here yet). */
    pinned: boolean | null;
    onPin: () => void;
    /** A chat: makes it a task. */
    onMakeTask?: (() => void) | undefined;
    /** A chat: closes it. */
    onCloseChat?: (() => void) | undefined;
    /** The ⋯ menu's rows (Start, Done, Drop, Star, …); none: no menu. */
    menuRows?: readonly MenuRow[] | undefined;
    railToggle?: Snippet | undefined;
    /** Small screens: "Make a task" as an icon. */
    compact?: boolean;
  }

  let {
    projectKey,
    color,
    number,
    title,
    status,
    onRename,
    dots = null,
    dotLabel = () => '',
    onDot = () => undefined,
    pinned,
    onPin,
    onMakeTask,
    onCloseChat,
    menuRows,
    railToggle,
    compact = false,
  }: Props = $props();
</script>

<div class="header" class:compact>
  <div class="start" class:compact>
    <ProjectKey {projectKey} {color} {number} />
    <h1 class="title">
      <EditableTitle
        {title}
        {onRename}
        label={number === null ? 'Chat title' : 'Task title'}
        maxLength={TASK_TITLE_MAX}
        size="md"
      />
    </h1>
    <StatusIcon state={taskState(status)} />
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
    {#if pinned !== null}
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
    {#if menuRows && menuRows.length > 0}
      <OverflowMenu label="Task options" rows={menuRows} sheet={compact} />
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

  /* A phone's back button comes first. */
  .start.compact {
    padding-left: var(--space-1);
  }

  .title {
    display: flex;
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
