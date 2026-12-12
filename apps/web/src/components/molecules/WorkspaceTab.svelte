<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import type { Attachment } from 'svelte/attachments';
  import { DRAG_IGNORE_ATTR } from '../../lib/actions/drag.ts';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    label: string;
    /** `~/…` path, shown as the tooltip. */
    path: string;
    href: string;
    active: boolean;
    onSelect: () => void;
    onClose: () => void;
    /** Makes the tab a drag handle. */
    handle: Attachment<HTMLElement>;
    /** This tab is under the pointer; any tab is, when `sorting`. */
    dragging: boolean;
    sorting: boolean;
    /** Pixels the tab is drawn away from its place. */
    shift: number;
    /** Name of the other machine the workspace lives on. */
    machine?: string | null;
    offline?: boolean;
  }

  let {
    label,
    path,
    href,
    active,
    onSelect,
    onClose,
    handle,
    dragging,
    sorting,
    shift,
    machine = null,
    offline = false,
  }: Props = $props();

  const where = $derived(
    machine === null ? path : `${machine}${offline ? ' (offline)' : ''}: ${path}`,
  );

  /** The release that ends a drag is not a click. */
  let dragged = false;
  $effect(() => {
    if (dragging) dragged = true;
  });

  function onClick(event: MouseEvent) {
    if (dragged) {
      event.preventDefault();
      return;
    }
    // Modified clicks keep the browser's behaviour (open in a new tab or window).
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    onSelect();
  }

  function onAuxClick(event: MouseEvent) {
    if (event.button !== 1) return;
    event.preventDefault();
    onClose();
  }
</script>

<div
  role="presentation"
  class="tab"
  class:active
  class:dragging
  class:sorting
  class:offline
  title={where}
  data-active={active || undefined}
  style:transform={shift ? `translateX(${String(shift)}px)` : undefined}
  onpointerdown={() => (dragged = false)}
  oncontextmenu={(event) => {
    if (dragging) event.preventDefault();
  }}
  {@attach handle}
>
  <a
    class="link"
    role="tab"
    aria-selected={active}
    {href}
    draggable="false"
    onclick={onClick}
    onauxclick={onAuxClick}
  >
    <span class="label">{label}</span>
    {#if machine !== null}
      <span class="machine">{machine}</span>
      {#if offline}<span class="visually-hidden">(offline)</span>{/if}
    {/if}
  </a>
  <button
    type="button"
    class="close"
    aria-label="Close {label}"
    onclick={onClose}
    {...{ [DRAG_IGNORE_ATTR]: true }}
  >
    <Icon icon={X} size={14} />
  </button>
</div>

<style>
  /* The right edge is cut at an angle; the active tab takes the board colour and joins it. */
  .tab {
    position: relative;
    display: flex;
    align-items: center;
    flex: 0 1 auto;
    min-width: var(--tab-min-width, 96px);
    max-width: var(--tab-max-width, 220px);
    height: var(--tab-height);
    padding-right: calc(var(--tab-slant) - 2px);
    border-radius: 10px 0 0 0;
    clip-path: polygon(0 0, calc(100% - var(--tab-slant)) 0, 100% 100%, 0 100%);
    color: var(--color-ink-muted);
    /* Swiping scrolls the row; a long press drags the tab. */
    touch-action: pan-x;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    transition:
      background-color var(--duration-fast) var(--ease-out),
      color var(--duration-fast) var(--ease-out);
  }

  .tab:hover {
    background: var(--color-chrome-hover);
    color: var(--color-ink);
  }

  .tab.active {
    background: var(--color-canvas);
    color: var(--color-ink);
  }

  .tab.sorting:not(.dragging) {
    transition: transform var(--duration-fast) var(--ease-out);
  }

  .tab.dragging {
    z-index: 1;
    background: var(--color-chrome-hover);
    color: var(--color-ink);
    cursor: grabbing;
  }

  .tab.dragging.active {
    background: var(--color-canvas);
  }

  .link {
    display: flex;
    align-items: center;
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0 var(--space-1) 0 var(--space-3);
    color: inherit;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-decoration: none;
  }

  .link:focus-visible {
    outline-offset: -3px;
    border-radius: 8px 0 0 0;
  }

  .label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .machine {
    flex: none;
    margin-left: var(--space-1);
    padding: 0 var(--space-1);
    border-radius: var(--radius-sm);
    background: var(--color-chrome-hover);
    font-size: var(--text-xs);
    font-weight: var(--weight-regular);
  }

  .offline .label,
  .offline .machine {
    opacity: 0.55;
  }

  .offline .machine {
    text-decoration: line-through;
  }

  .close {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: inherit;
    opacity: 0;
    cursor: pointer;
    transition: opacity var(--duration-fast) var(--ease-out);
  }

  .close:hover {
    background: var(--color-surface-active);
  }

  .tab:hover .close,
  .tab.active .close,
  .close:focus-visible {
    opacity: 0.8;
  }

  @media (hover: none) {
    .close {
      opacity: 0.8;
    }
  }
</style>
