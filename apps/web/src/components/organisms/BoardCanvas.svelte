<script lang="ts">
  import type { Point, Size } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { BOARD_ITEM_ATTR, PAN_IGNORE_ATTR, panZoom } from '../../lib/actions/panZoom.ts';
  import { dotGrid } from '../../lib/core/dotGrid.ts';
  import type { Viewport } from '../../lib/core/viewport.ts';

  interface Props {
    viewport: Viewport;
    onViewportChange: (viewport: Viewport) => void;
    onResize: (size: Size) => void;
    /** Double-click on empty board, at a canvas-relative screen point. */
    onDoubleClick?: (point: Point) => void;
    /** Board items, positioned in world coordinates. */
    children: Snippet;
  }

  let { viewport, onViewportChange, onResize, onDoubleClick, children }: Props = $props();

  /** Screen pixels a press may move and still count as a click. */
  const CLICK_SLOP = 4;

  /**
   * Double-click on empty board. Ignored on windows and when either press of the pair panned
   * the board.
   */
  const doubleClick: Attachment<HTMLElement> = (node) => {
    let press: Point | null = null;
    let moved = [false, false];
    const onDown = (event: PointerEvent) => {
      if (!event.isPrimary) return;
      press = { x: event.clientX, y: event.clientY };
      moved = [moved[1] ?? false, false];
    };
    const onMove = (event: PointerEvent) => {
      if (!press || !event.isPrimary) return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_SLOP)
        moved[1] = true;
    };
    const onUp = () => {
      press = null;
    };
    const onDblClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(`[${BOARD_ITEM_ATTR}], [${PAN_IGNORE_ATTR}]`)) return;
      if (moved.some(Boolean)) return;
      const rect = node.getBoundingClientRect();
      onDoubleClick?.({ x: event.clientX - rect.left, y: event.clientY - rect.top });
    };
    node.addEventListener('pointerdown', onDown);
    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', onUp);
    node.addEventListener('dblclick', onDblClick);
    return () => {
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', onUp);
      node.removeEventListener('dblclick', onDblClick);
    };
  };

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
  })}
  {@attach doubleClick}
>
  <!-- One transform places every item: items use world coordinates, never screen math. -->
  <div
    class="world"
    style:transform="translate({viewport.x}px, {viewport.y}px) scale({viewport.zoom})"
  >
    {@render children()}
  </div>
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
