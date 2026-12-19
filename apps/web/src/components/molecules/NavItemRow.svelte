<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import Pin from '@lucide/svelte/icons/pin';
  import PinOff from '@lucide/svelte/icons/pin-off';
  import SquareCheck from '@lucide/svelte/icons/square-check';
  import X from '@lucide/svelte/icons/x';
  import type { Attachment } from 'svelte/attachments';
  import Icon from '../atoms/Icon.svelte';
  import ActivityTime from '../atoms/ActivityTime.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import StatusIcon from '../atoms/StatusIcon.svelte';
  import { NAV_ROW_ATTR, NAV_ROW_BUTTON_ATTR, navRowKeydown } from '../../lib/actions/navRow.ts';
  import { rowSwipe } from '../../lib/actions/rowSwipe.ts';
  import { taskState } from '../../lib/core/statusState.ts';
  import { getNavRowActions } from './navRowActions.ts';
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
    /** In a list of pins, where every row is pinned: no pin marker. */
    inPins?: boolean;
    /** Just pinned or put back: scrolls into view and lights up for a moment. */
    landed?: boolean;
  }

  let {
    item,
    current = false,
    onSelect,
    drag,
    snippet = '',
    touch = false,
    showKind = false,
    inPins = false,
    landed = false,
  }: Props = $props();

  /** Set inside the side nav: swipes, the menu, hover buttons and keys. */
  const actionsOf = getNavRowActions();
  const actions = $derived(actionsOf());

  const isTask = $derived(item.ref.kind === 'task');
  const pinLabel = $derived(item.pinned ? 'Unpin' : 'Pin');
  const closeLabel = $derived(isTask ? 'Done' : 'Close chat');

  let wrapper = $state<HTMLElement>();

  $effect(() => {
    if (!landed || !wrapper) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    wrapper.scrollIntoView({ block: 'nearest', behavior: still ? 'instant' : 'smooth' });
  });

  const swipe: Attachment<HTMLElement> = (node) => {
    if (!touch || !actions) return;
    const { pin, close } = actions;
    return rowSwipe((action) => {
      if (action === 'pin') pin(item);
      else close(item);
    })(node);
  };

  const keys = $derived(
    actions
      ? navRowKeydown({
          pin: () => {
            actions.pin(item);
          },
          close: () => {
            actions.close(item);
          },
          menu: () => {
            if (wrapper) actions.openMenu(item, wrapper, null);
          },
        })
      : undefined,
  );

  function onContextMenu(event: MouseEvent) {
    // A held finger opens the menu through the drag's hold, which takes the event first.
    if (!actions || !wrapper || event.defaultPrevented) return;
    event.preventDefault();
    // The keyboard's menu key has no pointer position: the menu goes under the row.
    const keyboard = event.clientX === 0 && event.clientY === 0;
    actions.openMenu(item, wrapper, keyboard ? null : { x: event.clientX, y: event.clientY });
  }
</script>

<div
  class="swipe"
  class:touch
  class:actions={actions !== undefined}
  class:landed
  bind:this={wrapper}
  {...{ [NAV_ROW_ATTR]: '' }}
  {@attach swipe}
>
  {#if touch && actions}
    <div class="behind pin" class:unpin={item.pinned} aria-hidden="true">
      <Icon icon={item.pinned ? PinOff : Pin} size={18} />{pinLabel}
    </div>
    <div class="behind close" aria-hidden="true">
      {isTask ? 'Done' : 'Close'}<Icon icon={isTask ? Check : X} size={18} />
    </div>
  {/if}
  <button
    type="button"
    class="row"
    class:current
    class:touch
    class:draggable={drag !== undefined}
    class:chat={item.ref.kind === 'chat'}
    aria-current={current ? 'page' : undefined}
    aria-haspopup={actions ? 'menu' : undefined}
    aria-keyshortcuts={actions ? 'P E Shift+F10' : undefined}
    onclick={onSelect}
    oncontextmenu={onContextMenu}
    onkeydown={keys}
    {...{ [NAV_ROW_BUTTON_ATTR]: '' }}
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
    <span class="tail">
      {#if item.pinned && !inPins}
        <span class="pin" title="Pinned" role="img" aria-label="Pinned">
          <Icon icon={Pin} size={14} />
        </span>
      {/if}
      <span class="when"><ActivityTime at={item.activityAt} /></span>
    </span>
    <StatusIcon state={taskState(item.status)} />
    {#if snippet !== ''}<span class="snippet">{snippet}</span>{/if}
  </button>
  {#if actions && !touch}
    <!-- P and E do the same from the focused row, so these stay out of the Tab order. -->
    <span class="hover-actions">
      <button
        type="button"
        class="hover-button"
        tabindex="-1"
        aria-label={pinLabel}
        title="{pinLabel} (P)"
        onclick={() => {
          actions.pin(item);
        }}
      >
        <Icon icon={item.pinned ? PinOff : Pin} size={14} />
      </button>
      <button
        type="button"
        class="hover-button ok"
        tabindex="-1"
        aria-label={closeLabel}
        title="{closeLabel} (E)"
        onclick={() => {
          actions.close(item);
        }}
      >
        <Icon icon={isTask ? Check : X} size={14} />
      </button>
    </span>
  {/if}
</div>

<style>
  .swipe {
    position: relative;
    border-radius: var(--radius-sm);
  }

  /* The page scrolls up and down; sideways is the row's swipe. */
  .swipe.touch.actions {
    touch-action: pan-y;
  }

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
    position: relative;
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

  .swipe:hover > .row {
    background: var(--color-surface-hover);
  }

  /* Where a row just pinned landed: a wash of accent, under the text, that fades. */
  .swipe.landed > .row {
    --landed-wash: inset 0 0 0 100vmax color-mix(in srgb, var(--color-accent) 22%, transparent);

    animation: land-fade 1200ms ease-in forwards;
  }

  @keyframes land-fade {
    from,
    35% {
      box-shadow: var(--landed-wash);
    }

    to {
      box-shadow: inset 0 0 0 100vmax transparent;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .swipe.landed > .row {
      box-shadow: var(--landed-wash);
      animation: none;
    }
  }

  .row:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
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

  .tail {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-2);
  }

  .kind,
  .pin,
  .when {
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

  /* Swipe: the row slides off the action it would take. */
  .swipe.touch.actions > .row {
    background: var(--color-surface);
    transform: translateX(var(--swipe-dx, 0));
  }

  .swipe[data-swipe] > .row {
    box-shadow: 0 1px 4px rgb(20 20 25 / 0.18);
  }

  .swipe[data-settling] > .row {
    transition: transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }

  .swipe > .row.current {
    background: var(--color-surface-active);
  }

  .behind {
    position: absolute;
    inset: 0;
    display: none;
    align-items: center;
    gap: var(--space-2);
    padding: 0 var(--space-4);
    border-radius: var(--radius-sm);
    color: #fff;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    opacity: 0.72;
  }

  .behind :global(svg) {
    transition: transform var(--duration-fast) var(--ease-out);
  }

  .swipe[data-armed] .behind {
    opacity: 1;
  }

  .swipe[data-armed] .behind :global(svg) {
    transform: scale(1.25);
  }

  .behind.pin {
    background: var(--color-accent);
  }

  .behind.pin.unpin {
    background: var(--color-ink-muted);
  }

  .behind.close {
    justify-content: flex-end;
    background: var(--color-success);
  }

  .swipe[data-swipe='right'] .behind.pin,
  .swipe[data-swipe='left'] .behind.close {
    display: flex;
  }

  /* The open menu's row stands above the scrim. */
  .swipe:global([data-pressed]) {
    z-index: calc(var(--z-tooltip) - 1);
    background: var(--color-surface);
    box-shadow: var(--shadow-dialog);
  }

  /*
   * Pointer screens: hovering or focusing a row shows Pin and Done in place of its pin marker and
   * time. Those keep their place, always at least as wide as the buttons, so nothing else moves.
   */
  .hover-actions {
    position: absolute;
    top: var(--space-1);
    /* Past the status icon (14px) and its gap. */
    right: calc(var(--space-2) + 14px + var(--space-2));
    display: none;
    gap: 2px;
    height: 24px;
  }

  .hover-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    cursor: pointer;
  }

  .hover-button:hover {
    background: var(--color-surface-active);
    color: var(--color-ink);
  }

  .hover-button.ok:hover {
    color: var(--color-success);
  }

  .swipe.actions:not(.touch):is(:hover, :focus-within) .hover-actions {
    display: inline-flex;
  }

  .swipe.actions:not(.touch) .tail {
    /* The two buttons and their gap. */
    min-width: 50px;
  }

  .swipe.actions:not(.touch):is(:hover, :focus-within) .tail {
    visibility: hidden;
  }
</style>
