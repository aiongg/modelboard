<script lang="ts">
  import MoveDiagonal from '@lucide/svelte/icons/move-diagonal-2';
  import { GRID_SIZE, type Point, type Rect, type Size, type SnapGuide } from '@modelboard/shared';
  import { untrack, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { doubleClick } from '../../lib/actions/doubleClick.ts';
  import { drag } from '../../lib/actions/drag.ts';
  import {
    dotsLabel,
    landMove,
    landResize,
    RESIZE_EDGES,
    resizeRect,
    sizeInDots,
    snapMovedRect,
    type Landing,
    type ResizeEdge,
  } from '../../lib/core/windowGeometry.ts';
  import Button from '../atoms/Button.svelte';
  import Dialog from '../atoms/Dialog.svelte';
  import Icon from '../atoms/Icon.svelte';
  import ResizeHandle from '../atoms/ResizeHandle.svelte';
  import type { WindowCard, WindowControls, WindowMaximize, WindowRemoval } from '../types.ts';

  interface Props {
    rect: Rect;
    z: number;
    minSize: Size;
    /** Current board zoom, to turn pointer movement into world movement. */
    zoom: number;
    /**
     * How much larger the content lays out its UI (CSS `zoom`), so its text keeps its size on
     * screen in Work. The window's geometry, frame controls and resize handles keep board size.
     */
    uiScale: number;
    /**
     * On or near the screen. Only then does the content take a new `uiScale`, so a new scale
     * reflows only the windows that show it; the others take it as they come near.
     */
    nearView: boolean;
    /** Accessible name of the window. */
    label: string;
    /** Live geometry while moving or resizing; snapped to the grid and neighbours on release. */
    onRect: (rect: Rect) => void;
    /** The other windows' rects, read as a move or resize begins, to snap to. */
    neighbours: () => readonly Rect[];
    /** The window last clicked or focused: it takes the wheel for its scrollable content. */
    active: boolean;
    /** A press anywhere on the window: raise it. */
    onFront: () => void;
    /** Large screens: a click on the window's card goes to the window's cell in Work. */
    onZoomTo: () => void;
    /** Large screens: a double-click on the header. */
    onHeaderDoubleClick: () => void;
    /**
     * Large screens: a header or card drag only reports the pointer (`onMovePointer`) and the
     * page places the window where it is dropped; nothing snaps, and the edges do not resize.
     */
    slots: boolean;
    /** Being dragged into a slot: drawn see-through, following `rect`, without gliding. */
    lifted: boolean;
    /** A tab behind its slot's active tab: kept mounted, not shown. */
    hidden: boolean;
    /** The header's maximize button; null hides it. A maximized window does not move. */
    maximize: WindowMaximize | null;
    /**
     * Large screens in Scan and Overview: the item's card, laid out `card.scale` times larger,
     * or its title covers the window, which stays mounted underneath, inert (drafts, scroll,
     * streams).
     */
    card: WindowCard | null;
    /** A press or focus anywhere on the window: make it the active one. */
    onActivate: () => void;
    /**
     * Small screens: a long press selects the window, and only a selected window moves,
     * resizes or closes. Otherwise it is part of the board: it can be tapped, panned over and
     * pinched.
     */
    touch: boolean;
    selected: boolean;
    onSelect: () => void;
    onDeselect: () => void;
    /** What the close button of a selected window does. */
    removal: WindowRemoval;
    /** The press ended: save whatever changed. */
    onCommit: () => void;
    /**
     * While this window is moved: the pointer's position in world coordinates, and how far it
     * moved since the press, in world units.
     */
    onMovePointer: (world: Point, delta: Point) => void;
    /**
     * A move ended. `drop` is true for a deliberate release; the answer is whether the window
     * was dropped on something, in which case it returns to where the move began, unsaved.
     */
    onMoveEnd: (drop: boolean) => boolean;
    /** Text of the drop overlay when something is being dropped on this window. */
    dropHint: string | null;
    children: Snippet<[WindowControls]>;
  }

  let {
    rect,
    z,
    minSize,
    zoom,
    uiScale,
    nearView,
    label,
    active,
    touch,
    selected,
    onSelect,
    onDeselect,
    removal,
    onRect,
    neighbours,
    onFront,
    onZoomTo,
    onHeaderDoubleClick,
    slots,
    lifted,
    hidden,
    maximize,
    card,
    onActivate,
    onCommit,
    onMovePointer,
    onMoveEnd,
    dropHint,
    children,
  }: Props = $props();

  let interaction = $state<'idle' | 'moving' | 'resizing'>('idle');

  let lastScale = untrack(() => uiScale);
  /** The UI scale the content is laid out at. */
  const contentScale = $derived.by(() => {
    if (nearView) lastScale = uiScale;
    return lastScale;
  });
  /** How long a press rests on a window to select it. */
  const HOLD_MS = 450;

  let confirming = $state(false);
  const picked = $derived(touch && selected);

  function requestRemove() {
    if (removal.warning === null) removal.run();
    else confirming = true;
  }

  // The latest rect this window sent; the `rect` prop catches up on the next render.
  let start: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let current: Rect = start;

  function update(next: Rect) {
    current = next;
    onRect(next);
  }

  /** What the window snaps to on release, shown while it moves or resizes. */
  let guides = $state<readonly SnapGuide[]>([]);
  /** Where a resize will land, labelled with its size while the resize lasts. */
  let resized = $state<Rect | null>(null);
  let others: readonly Rect[] = [];
  /** Alt held: the window snaps to the grid only. */
  let free = false;

  function startGesture() {
    start = current = rect;
    others = neighbours();
    free = false;
  }

  const landing = (): Landing => ({ neighbours: free ? [] : others, zoom });

  function finish(moved: boolean, snap: (r: Rect) => Rect) {
    guides = [];
    resized = null;
    if (moved) update(snap(current));
    interaction = 'idle';
    onCommit();
  }

  let windowEl: HTMLElement | null = null;
  /** Where the press grabbed the window, in world units from its top left. */
  let grab: Point = { x: 0, y: 0 };

  function beginMove(pointer: Point) {
    startGesture();
    const box = windowEl?.getBoundingClientRect();
    grab = box ? { x: (pointer.x - box.left) / zoom, y: (pointer.y - box.top) / zoom } : grab;
  }

  function moveBy(delta: Point, _pointer: Point, event: PointerEvent) {
    if (maximize?.on) return;
    interaction = 'moving';
    const world = { x: start.x + grab.x + delta.x, y: start.y + grab.y + delta.y };
    if (slots) {
      onMovePointer(world, delta);
      return;
    }
    free = event.altKey;
    update({ ...start, x: start.x + delta.x, y: start.y + delta.y });
    guides = landMove(current, minSize, landing()).guides;
    onMovePointer(world, delta);
  }

  function endMove(moved: boolean, _held: boolean, cancelled: boolean) {
    if (slots) {
      if (interaction === 'moving') onMoveEnd(moved && !cancelled);
      interaction = 'idle';
      onCommit();
      return;
    }
    const dropped = onMoveEnd(moved && !cancelled);
    if (dropped) {
      guides = [];
      update(start);
      interaction = 'idle';
      onCommit();
    } else {
      finish(moved, (r) => landMove(r, minSize, landing()).rect);
    }
  }

  const headerDrag = drag({
    getZoom: () => zoom,
    onStart: beginMove,
    onMove: moveBy,
    onEnd: endMove,
  });
  const headerZoom = doubleClick(() => {
    if (!touch) onHeaderDoubleClick();
  });

  /** What the content attaches to its header. */
  const dragHandle: Attachment<HTMLElement> = (node) => {
    const detachDrag = headerDrag(node);
    const detachZoom = headerZoom(node);
    return () => {
      detachDrag?.();
      detachZoom?.();
    };
  };

  /** Whether the last press on the card moved it, so its click must not go to the window. */
  let cardPressMoved = false;
  const cardDrag = drag({
    getZoom: () => zoom,
    onStart: (pointer) => {
      cardPressMoved = false;
      beginMove(pointer);
    },
    onMove: moveBy,
    onEnd: (moved, held, cancelled) => {
      cardPressMoved = moved;
      endMove(moved, held, cancelled);
    },
  });

  function onCardClick(event: MouseEvent) {
    // Keyboard activation has no pointer press (detail 0).
    if (event.detail === 0 || !cardPressMoved) onZoomTo();
    cardPressMoved = false;
  }

  const covered = $derived(card !== null && !touch);

  /** Small screens: the whole window is the drag handle, once selected. */
  const wholeWindow = drag({
    getZoom: () => zoom,
    holdMs: () => (selected ? 0 : HOLD_MS),
    onHold: () => {
      onSelect();
    },
    onStart: beginMove,
    onMove: moveBy,
    onEnd: (moved, held, cancelled) => {
      endMove(moved, held, cancelled);
      // A tap on the selected window puts it back.
      if (!moved && !held) onDeselect();
    },
  });

  const resizers = Object.fromEntries(
    RESIZE_EDGES.map((edge) => [
      edge,
      drag({
        getZoom: () => zoom,
        onStart: () => {
          startGesture();
        },
        onMove: (delta, _pointer, event) => {
          interaction = 'resizing';
          free = event.altKey;
          update(resizeRect(start, edge, delta, minSize));
          const landed = landResize(current, edge, minSize, landing());
          guides = landed.guides;
          resized = landed.rect;
        },
        onEnd: (moved) => {
          finish(moved, (r) => landResize(r, edge, minSize, landing()).rect);
        },
      }),
    ]),
  ) as Record<ResizeEdge, Attachment<HTMLElement>>;

  function nudge(cellsX: number, cellsY: number) {
    update(
      snapMovedRect(
        { ...rect, x: rect.x + cellsX * GRID_SIZE, y: rect.y + cellsY * GRID_SIZE },
        minSize,
      ),
    );
    onCommit();
  }

  /** Raise and activate on press (capture, before content handles it); save once it ends. */
  const frame: Attachment<HTMLElement> = (node) => {
    windowEl = node;
    const onDown = () => {
      onFront();
      onActivate();
    };
    const onFocus = () => {
      onActivate();
    };
    // A move or resize saves when it ends, as one step: on small screens the whole window is
    // the drag handle, whose release comes after this one.
    const onUp = () => {
      if (interaction === 'idle') onCommit();
    };
    // The browser's own long-press menu would fight the one that selects.
    const onContextMenu = (event: Event) => {
      if (touch) event.preventDefault();
    };
    node.addEventListener('pointerdown', onDown, true);
    node.addEventListener('focusin', onFocus);
    node.addEventListener('pointerup', onUp);
    node.addEventListener('contextmenu', onContextMenu);
    return () => {
      windowEl = null;
      node.removeEventListener('pointerdown', onDown, true);
      node.removeEventListener('focusin', onFocus);
      node.removeEventListener('pointerup', onUp);
      node.removeEventListener('contextmenu', onContextMenu);
    };
  };
</script>

<div
  class="window"
  class:touch
  class:selected={picked}
  class:settled={interaction === 'idle' && !lifted}
  class:lifted
  class:hidden
  inert={hidden}
  role="group"
  aria-label={label}
  data-board-item
  data-pan-ignore={picked ? '' : undefined}
  data-active={active ? '' : undefined}
  data-interaction={interaction}
  style:translate="{rect.x}px {rect.y}px"
  style:width="{rect.width}px"
  style:height="{rect.height}px"
  style:z-index={z}
  style:--zoom={zoom}
  style:--board-preview-zoom={covered ? card?.scale : undefined}
  {@attach frame}
  {@attach touch ? wholeWindow : undefined}
>
  <div class="content" class:covered inert={covered} style:--ui-scale={contentScale}>
    {@render children({
      dragHandle,
      nudge,
      dragging: interaction === 'moving' || lifted,
      active,
      maximize,
    })}
  </div>
  {#if card && covered}
    {@const controls = {
      dragHandle,
      nudge,
      dragging: interaction === 'moving' || lifted,
      active,
      maximize: null,
    }}
    {#if card.title}
      <div class="preview" inert>
        <div class="titled" style:background={card.title.background}>
          <Icon icon={card.title.icon} size={18} />
          <span class="name">{card.title.title}</span>
        </div>
      </div>
    {:else}
      <div class="preview" inert>{@render card.content(controls)}</div>
    {/if}
    <!-- The whole surface moves the window or goes to it; the card under it only shows. -->
    <button
      type="button"
      class="surface"
      class:dragging={interaction === 'moving'}
      aria-label={card.label}
      onclick={onCardClick}
      {@attach cardDrag}
    ></button>
  {/if}
  {#if dropHint}
    <div class="drop" role="status" data-drop-overlay>{dropHint}</div>
  {/if}
  {#if !touch && !slots}
    {#each RESIZE_EDGES as edge (edge)}
      <ResizeHandle {edge} attach={resizers[edge]} />
    {/each}
  {:else if selected}
    <button
      type="button"
      class="control close"
      aria-label={removal.label}
      data-drag-ignore
      onclick={requestRemove}
    >
      <Icon icon={removal.icon} size={22} />
    </button>
    <div
      class="control resize"
      aria-hidden="true"
      data-drag-ignore
      data-pan-ignore
      {@attach resizers.se}
    >
      <Icon icon={MoveDiagonal} size={22} />
    </div>
  {/if}
</div>

{#if guides.length > 0}
  <div class="guides" aria-hidden="true" style:z-index={z + 1} style:--zoom={zoom}>
    {#each guides as guide, i (i)}
      <div
        class="guide"
        style:translate="{Math.min(guide.x1, guide.x2)}px {Math.min(guide.y1, guide.y2)}px"
        style:width="{Math.abs(guide.x2 - guide.x1)}px"
        style:height="{Math.abs(guide.y2 - guide.y1)}px"
      ></div>
    {/each}
  </div>
{/if}

{#if resized}
  <div
    class="size-label"
    aria-hidden="true"
    style:z-index={z + 1}
    style:--zoom={zoom}
    style:--x="{resized.x + resized.width / 2}px"
    style:--y="{resized.y + resized.height}px"
  >
    {dotsLabel(sizeInDots(resized))}
  </div>
{/if}

<!-- Beside the window, so presses in the dialog neither move it nor reach the board. -->
{#if confirming}
  <div data-pan-ignore>
    <Dialog
      open
      placement="confirm"
      label={removal.label}
      onClose={() => {
        confirming = false;
      }}
    >
      <p class="warning">{removal.warning}</p>
      <div class="choices">
        <Button
          size="lg"
          variant="outline"
          onclick={() => {
            confirming = false;
          }}
        >
          Cancel
        </Button>
        <Button size="lg" variant="primary" onclick={removal.run}>{removal.confirmLabel}</Button>
      </div>
    </Dialog>
  </div>
{/if}

<style>
  .window {
    position: absolute;
    left: 0;
    top: 0;
  }

  /* Snapping on release and changes from elsewhere glide; live dragging follows the pointer. */
  .window.settled {
    transition:
      translate var(--duration-fast) var(--ease-out),
      width var(--duration-fast) var(--ease-out),
      height var(--duration-fast) var(--ease-out);
  }

  /* Follows the pointer while dragged into a slot, over the drop zones' targets. */
  .window.lifted {
    opacity: 0.6;
  }

  .window.hidden {
    visibility: hidden;
  }

  /* A long press selects the window, never its text. */
  .window.touch {
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }

  /* Presses on a selected window move it; its content waits. Sizes are in screen pixels. */
  .window.selected {
    border-radius: var(--radius-window);
    outline: calc(3px / var(--zoom, 1)) solid var(--color-accent);
    outline-offset: calc(2px / var(--zoom, 1));
    touch-action: none;
  }

  .window.selected > :global(:not(.control)) {
    pointer-events: none;
  }

  .content {
    position: absolute;
    inset: 0;
    zoom: var(--ui-scale, 1);
  }

  /* Under the preview, also the parts of the content that lie above the rest of it. */
  .content.covered {
    z-index: 0;
  }

  .preview,
  .surface {
    position: absolute;
    inset: 0;
    z-index: 1;
  }

  .preview {
    pointer-events: none;
  }

  /* Laid out in screen pixels, so it reads the same at any zoom. */
  .titled {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    width: calc(100% * var(--zoom, 1));
    height: calc(100% * var(--zoom, 1));
    padding: var(--space-1);
    overflow: hidden;
    scale: calc(1 / var(--zoom, 1));
    transform-origin: top left;
    border-radius: calc(var(--radius-window) * var(--zoom, 1));
    background: var(--color-surface);
    text-align: center;
  }

  .titled > :global(svg) {
    flex: none;
  }

  .name {
    display: -webkit-box;
    flex: none;
    max-width: 100%;
    overflow: hidden;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    line-height: 1.25;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }

  .surface {
    padding: 0;
    border: 0;
    border-radius: var(--radius-window);
    background: none;
    cursor: pointer;
  }

  .surface.dragging {
    cursor: grabbing;
  }

  .surface:focus-visible {
    outline: calc(3px / var(--zoom, 1)) solid var(--color-focus);
    outline-offset: calc(2px / var(--zoom, 1));
  }

  /* Sizes are in screen pixels. Separate from the window's own border styling. */
  .drop {
    position: absolute;
    inset: 0;
    z-index: 4;
    display: grid;
    place-items: center;
    padding: var(--space-2);
    border-radius: var(--radius-window);
    background: color-mix(in srgb, var(--color-accent) 28%, transparent);
    outline: calc(2px / var(--zoom, 1)) dashed var(--color-accent);
    outline-offset: calc(-4px / var(--zoom, 1));
    color: var(--color-ink);
    font-size: calc(var(--text-sm) / var(--zoom, 1));
    font-weight: 600;
    text-align: center;
    pointer-events: none;
  }

  .control {
    position: absolute;
    z-index: 3;
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    padding: 0;
    border: 2px solid var(--color-surface);
    border-radius: 50%;
    background: var(--color-accent);
    color: var(--color-ink-inverse);
    box-shadow: var(--shadow-window);
    scale: calc(1 / var(--zoom, 1));
    touch-action: none;
  }

  .close {
    top: -24px;
    right: -24px;
  }

  .resize {
    right: -24px;
    bottom: -24px;
  }

  .warning {
    margin: 0;
    padding: var(--space-4) var(--space-4) 0;
  }

  .choices {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    padding: var(--space-4);
  }

  /* Above the window being dragged, which is in front of every other. One screen pixel wide. */
  .guides {
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
  }

  .guide {
    position: absolute;
    left: 0;
    top: 0;
    min-width: calc(1px / var(--zoom, 1));
    min-height: calc(1px / var(--zoom, 1));
    margin: calc(-0.5px / var(--zoom, 1));
    background: var(--color-accent);
  }

  /* Centred under where the window will land, at one size on screen. */
  .size-label {
    position: absolute;
    left: 0;
    top: 0;
    translate: calc(var(--x) - 50%) calc(var(--y) + 8px / var(--zoom, 1));
    scale: calc(1 / var(--zoom, 1));
    transform-origin: top center;
    padding: 2px var(--space-2);
    border-radius: var(--radius-pill);
    background: var(--color-accent);
    color: var(--color-ink-inverse);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;
  }

  .window[data-interaction='resizing'] {
    user-select: none;
    -webkit-user-select: none;
  }
</style>
