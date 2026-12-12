<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ChevronUp from '@lucide/svelte/icons/chevron-up';
  import type { Point, Size } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { BOARD_ITEM_ATTR, PAN_IGNORE_ATTR, panZoom } from '../../lib/actions/panZoom.ts';
  import { tap } from '../../lib/actions/tap.ts';
  import type { BoardLevel, LevelStep } from '../../lib/core/boardLevels.ts';
  import { dotGrid } from '../../lib/core/dotGrid.ts';
  import type { Viewport } from '../../lib/core/viewport.ts';
  import type { InputDevicePreference } from '../../lib/core/wheel.ts';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    viewport: Viewport;
    onViewportChange: (viewport: Viewport) => void;
    onResize: (size: Size) => void;
    /** What the wheel is on this device: decides whether it zooms or pans. */
    inputDevice: InputDevicePreference;
    /** Large screens' level: zoom gestures step between levels. Null pans and zooms freely. */
    level?: BoardLevel | null;
    /** One level out (1) or in (-1), about a canvas point or the current cell. */
    onLevelStep?: (step: LevelStep, point: Point | null) => void;
    /** Work: the edge arrows move to the neighbouring cell. */
    onMoveCell?: (cols: number, rows: number) => void;
    /** A press on empty board, with any button. */
    onEmptyPress?: () => void;
    /** A tap or click on empty board that didn't pan it, at a canvas-relative screen point. */
    onEmptyTap?: (point: Point) => void;
    /** Double-click (double-tap on touch) on empty board, at a canvas-relative screen point. */
    onDoubleClick?: (point: Point) => void;
    /** Board items, positioned in world coordinates. */
    children: Snippet;
  }

  let {
    viewport,
    onViewportChange,
    onResize,
    inputDevice,
    level = null,
    onLevelStep,
    onMoveCell,
    onEmptyPress,
    onEmptyTap,
    onDoubleClick,
    children,
  }: Props = $props();

  /** Screen pixels a press may move and still count as a click. */
  const CLICK_SLOP = 4;
  /** Touch: the second tap must land this close in time and space to make a double tap. */
  const DOUBLE_TAP_MS = 320;
  const DOUBLE_TAP_SLOP = 24;

  const onEmptyBoard = (target: EventTarget | null) =>
    !(target instanceof Element && target.closest(`[${BOARD_ITEM_ATTR}], [${PAN_IGNORE_ATTR}]`));

  /**
   * Double-click, or double-tap on touch screens, on empty board. Ignored on windows and when
   * either press of the pair panned the board or was part of a pinch.
   */
  const doubleClick: Attachment<HTMLElement> = (node) => {
    let press: (Point & { id: number }) | null = null;
    let moved = [false, false];
    let touches = 0;
    let lastTap: (Point & { at: number }) | null = null;
    let lastPointerType = 'mouse';

    const fire = (clientX: number, clientY: number) => {
      const rect = node.getBoundingClientRect();
      onDoubleClick?.({ x: clientX - rect.left, y: clientY - rect.top });
    };

    const onDown = (event: PointerEvent) => {
      lastPointerType = event.pointerType;
      if (event.pointerType === 'touch') touches += 1;
      if (!event.isPrimary) {
        press = null;
        lastTap = null;
        return;
      }
      press = { id: event.pointerId, x: event.clientX, y: event.clientY };
      moved = [moved[1] ?? false, false];
    };
    const onMove = (event: PointerEvent) => {
      if (press?.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_SLOP)
        moved[1] = true;
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerType === 'touch') touches = Math.max(0, touches - 1);
      const wasPress = press?.id === event.pointerId;
      press = null;
      if (!wasPress || event.pointerType !== 'touch') return;
      if (moved[1] || touches > 0 || !onEmptyBoard(event.target)) {
        lastTap = null;
        return;
      }
      const tapAt = { x: event.clientX, y: event.clientY, at: event.timeStamp };
      const isDouble =
        lastTap !== null &&
        tapAt.at - lastTap.at <= DOUBLE_TAP_MS &&
        Math.hypot(tapAt.x - lastTap.x, tapAt.y - lastTap.y) <= DOUBLE_TAP_SLOP;
      lastTap = isDouble ? null : tapAt;
      if (isDouble) fire(event.clientX, event.clientY);
    };
    const onCancel = (event: PointerEvent) => {
      if (event.pointerType === 'touch') touches = Math.max(0, touches - 1);
      press = null;
      lastTap = null;
    };
    const onDblClick = (event: MouseEvent) => {
      // Touch double taps are handled above; some browsers also report them as dblclick.
      if (lastPointerType === 'touch') return;
      if (!onEmptyBoard(event.target) || moved.some(Boolean)) return;
      fire(event.clientX, event.clientY);
    };
    node.addEventListener('pointerdown', onDown);
    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', onUp);
    node.addEventListener('pointercancel', onCancel);
    node.addEventListener('dblclick', onDblClick);
    return () => {
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', onUp);
      node.removeEventListener('pointercancel', onCancel);
      node.removeEventListener('dblclick', onDblClick);
    };
  };

  /**
   * When the canvas moves sideways on the page (the navigation pinned or unpinned beside it),
   * pans by the same amount so the board's content stays where it was on screen.
   */
  const keepInPlace: Attachment<HTMLElement> = (node) => {
    let left = node.getBoundingClientRect().left;
    const observer = new ResizeObserver(() => {
      const next = node.getBoundingClientRect().left;
      const shift = next - left;
      left = next;
      if (shift !== 0) onViewportChange({ ...viewport, x: viewport.x - shift });
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  };

  const ARROWS = [
    { side: 'left', icon: ChevronLeft, label: 'Screen to the left', cols: -1, rows: 0 },
    { side: 'right', icon: ChevronRight, label: 'Screen to the right', cols: 1, rows: 0 },
    { side: 'top', icon: ChevronUp, label: 'Screen above', cols: 0, rows: -1 },
    { side: 'bottom', icon: ChevronDown, label: 'Screen below', cols: 0, rows: 1 },
  ] as const;

  let width = $state(0);
  let height = $state(0);
  const grid = $derived(dotGrid(viewport));

  $effect(() => {
    onResize({ width, height });
  });
</script>

<div
  class="canvas"
  role="region"
  aria-label="Board"
  bind:clientWidth={width}
  bind:clientHeight={height}
  style:--grid-fine-size="{grid.fineSpacing}px"
  style:--grid-fine-x="{grid.fineOffset.x}px"
  style:--grid-fine-y="{grid.fineOffset.y}px"
  style:--grid-fine-alpha="{Math.round(grid.fineOpacity * 100)}%"
  style:--grid-coarse-size="{grid.coarseSpacing}px"
  style:--grid-coarse-x="{grid.coarseOffset.x}px"
  style:--grid-coarse-y="{grid.coarseOffset.y}px"
  {@attach panZoom({
    getViewport: () => viewport,
    onChange: (next) => {
      onViewportChange(next);
    },
    getInputDevice: () => inputDevice,
    getLevels: () =>
      level === null
        ? null
        : {
            level,
            step: (step, point) => {
              onLevelStep?.(step, point);
            },
          },
  })}
  {@attach doubleClick}
  {@attach keepInPlace}
  {@attach tap((event) => {
    if (!onEmptyBoard(event.target)) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    onEmptyTap?.({ x: event.clientX - rect.left, y: event.clientY - rect.top });
  })}
  onpointerdown={(event: PointerEvent) => {
    if (onEmptyBoard(event.target)) onEmptyPress?.();
  }}
>
  <!-- One transform places every item: items use world coordinates, never screen math. -->
  <div
    class="world"
    style:transform="translate({viewport.x}px, {viewport.y}px) scale({viewport.zoom})"
  >
    {@render children()}
  </div>
  {#if level === 'work' && onMoveCell}
    {#each ARROWS as arrow (arrow.side)}
      <button
        type="button"
        class="edge {arrow.side}"
        aria-label={arrow.label}
        data-pan-ignore
        onclick={() => {
          onMoveCell(arrow.cols, arrow.rows);
        }}
      >
        <Icon icon={arrow.icon} size={22} />
      </button>
    {/each}
  {/if}
</div>

<style>
  .canvas {
    position: absolute;
    inset: 0;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    background-color: var(--color-canvas);
    background-image:
      radial-gradient(circle, var(--color-grid-dot) 1px, transparent 1.5px),
      radial-gradient(
        circle,
        color-mix(in srgb, var(--color-grid-dot) var(--grid-fine-alpha), transparent) 1px,
        transparent 1.5px
      );
    background-size:
      var(--grid-coarse-size) var(--grid-coarse-size),
      var(--grid-fine-size) var(--grid-fine-size);
    background-position:
      var(--grid-coarse-x) var(--grid-coarse-y),
      var(--grid-fine-x) var(--grid-fine-y);
  }

  .canvas:global([data-space='held']) {
    cursor: grab;
  }

  .canvas:global([data-gesture='panning']),
  .canvas:global([data-gesture='pinching']) {
    cursor: grabbing;
  }

  /* Faint always, clear under the pointer; small, so they cover little of the windows. */
  .edge {
    position: absolute;
    z-index: var(--z-overlay);
    display: grid;
    place-items: center;
    padding: 0;
    border: 1px solid var(--color-border);
    background: var(--color-surface);
    box-shadow: var(--shadow-panel);
    color: var(--color-ink-muted);
    opacity: 0.4;
    cursor: pointer;
    transition: opacity var(--duration-fast) var(--ease-out);
  }

  .edge:hover,
  .edge:focus-visible {
    opacity: 1;
    color: var(--color-ink);
  }

  .left,
  .right {
    top: calc(50% - 28px);
    width: 28px;
    height: 56px;
  }

  .left {
    left: 0;
    border-left: 0;
    border-radius: 0 var(--radius-lg) var(--radius-lg) 0;
  }

  .right {
    right: 0;
    border-right: 0;
    border-radius: var(--radius-lg) 0 0 var(--radius-lg);
  }

  .top,
  .bottom {
    left: calc(50% - 28px);
    width: 56px;
    height: 28px;
  }

  .top {
    top: 0;
    border-top: 0;
    border-radius: 0 0 var(--radius-lg) var(--radius-lg);
  }

  .bottom {
    bottom: 0;
    border-bottom: 0;
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  }

  .world {
    position: absolute;
    left: 0;
    top: 0;
    width: 0;
    height: 0;
    transform-origin: 0 0;
    user-select: text;
    -webkit-user-select: text;
  }
</style>
