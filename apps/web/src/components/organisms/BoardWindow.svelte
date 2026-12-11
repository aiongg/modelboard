<script lang="ts">
  import { GRID_SIZE, type Rect, type Size } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { drag } from '../../lib/actions/drag.ts';
  import {
    RESIZE_EDGES,
    resizeRect,
    snapMovedRect,
    snapResizedRect,
    type ResizeEdge,
  } from '../../lib/core/windowGeometry.ts';
  import ResizeHandle from '../atoms/ResizeHandle.svelte';
  import type { WindowControls } from '../types.ts';

  interface Props {
    rect: Rect;
    z: number;
    minSize: Size;
    /** Current board zoom, to turn pointer movement into world movement. */
    zoom: number;
    /** Accessible name of the window. */
    label: string;
    /** Live geometry while moving or resizing; snapped to the grid on release. */
    onRect: (rect: Rect) => void;
    /** The window last clicked or focused: it takes the wheel for its scrollable content. */
    active: boolean;
    /** A press anywhere on the window: raise it. */
    onFront: () => void;
    /** A press or focus anywhere on the window: make it the active one. */
    onActivate: () => void;
    /** The press ended: save whatever changed. */
    onCommit: () => void;
    children: Snippet<[WindowControls]>;
  }

  let {
    rect,
    z,
    minSize,
    zoom,
    label,
    active,
    onRect,
    onFront,
    onActivate,
    onCommit,
    children,
  }: Props = $props();

  let interaction = $state<'idle' | 'moving' | 'resizing'>('idle');
  // The latest rect this window sent; the `rect` prop catches up on the next render.
  let start: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let current: Rect = start;

  function update(next: Rect) {
    current = next;
    onRect(next);
  }

  function finish(moved: boolean, snap: (r: Rect) => Rect) {
    if (moved) update(snap(current));
    interaction = 'idle';
    onCommit();
  }

  const dragHandle = drag({
    getZoom: () => zoom,
    onStart: () => {
      start = current = rect;
    },
    onMove: (delta) => {
      interaction = 'moving';
      update({ ...start, x: start.x + delta.x, y: start.y + delta.y });
    },
    onEnd: (moved) => {
      finish(moved, (r) => snapMovedRect(r, minSize));
    },
  });

  const resizers = Object.fromEntries(
    RESIZE_EDGES.map((edge) => [
      edge,
      drag({
        getZoom: () => zoom,
        onStart: () => {
          start = current = rect;
        },
        onMove: (delta) => {
          interaction = 'resizing';
          update(resizeRect(start, edge, delta, minSize));
        },
        onEnd: (moved) => {
          finish(moved, (r) => snapResizedRect(r, edge, minSize));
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
    const onDown = () => {
      onFront();
      onActivate();
    };
    const onFocus = () => {
      onActivate();
    };
    const onUp = () => {
      onCommit();
    };
    node.addEventListener('pointerdown', onDown, true);
    node.addEventListener('focusin', onFocus);
    node.addEventListener('pointerup', onUp);
    return () => {
      node.removeEventListener('pointerdown', onDown, true);
      node.removeEventListener('focusin', onFocus);
      node.removeEventListener('pointerup', onUp);
    };
  };
</script>

<div
  class="window"
  class:settled={interaction === 'idle'}
  role="group"
  aria-label={label}
  data-board-item
  data-active={active ? '' : undefined}
  data-interaction={interaction}
  style:translate="{rect.x}px {rect.y}px"
  style:width="{rect.width}px"
  style:height="{rect.height}px"
  style:z-index={z}
  style:--zoom={zoom}
  {@attach frame}
>
  {@render children({ dragHandle, nudge, dragging: interaction === 'moving', active })}
  {#each RESIZE_EDGES as edge (edge)}
    <ResizeHandle {edge} attach={resizers[edge]} />
  {/each}
</div>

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

  .window[data-interaction='resizing'] {
    user-select: none;
    -webkit-user-select: none;
  }
</style>
