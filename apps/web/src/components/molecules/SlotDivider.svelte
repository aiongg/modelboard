<script lang="ts">
  import { SLOT_GAP, type Divider } from '@modelboard/shared';
  import { drag } from '../../lib/actions/drag.ts';

  interface Props {
    divider: Divider;
    zoom: number;
    z: number;
    /** The sizes either side while it is dragged; null hides the label. */
    label: string | null;
    /** Live: the divider's new position along the axis it moves on, in world units. */
    onMove: (position: number) => void;
    /** The drag ended; `release` is false when it was called off. */
    onEnd: (release: boolean) => void;
  }

  let { divider, zoom, z, label, onMove, onEnd }: Props = $props();

  const vertical = $derived(divider.axis === 'vertical');
  /** A little wider than the gap, so it is easy to hit without covering the windows' edges. */
  const GRAB = SLOT_GAP + 4;

  let dragging = $state(false);
  let from = 0;

  const handle = drag({
    getZoom: () => zoom,
    onStart: () => {
      from = divider.position;
      dragging = true;
    },
    onMove: (delta) => {
      onMove(from + (vertical ? delta.x : delta.y));
    },
    onEnd: (moved, _held, cancelled) => {
      dragging = false;
      if (moved) onEnd(!cancelled);
    },
  });
</script>

<div
  class="divider"
  class:vertical
  class:dragging
  role="separator"
  aria-orientation={vertical ? 'vertical' : 'horizontal'}
  aria-label="Drag to resize the windows on either side"
  data-pan-ignore
  style:z-index={z}
  style:--zoom={zoom}
  style:translate={vertical
    ? `${divider.position - GRAB / 2}px ${divider.from}px`
    : `${divider.from}px ${divider.position - GRAB / 2}px`}
  style:width="{vertical ? GRAB : divider.to - divider.from}px"
  style:height="{vertical ? divider.to - divider.from : GRAB}px"
  {@attach handle}
>
  <span class="line"></span>
  {#if label !== null}
    <span class="label">{label}</span>
  {/if}
</div>

<!-- Sizes are in screen pixels. -->
<style>
  .divider {
    position: absolute;
    left: 0;
    top: 0;
    display: grid;
    place-items: center;
    cursor: row-resize;
    touch-action: none;
  }

  .divider.vertical {
    cursor: col-resize;
  }

  .line {
    width: 100%;
    height: calc(4px / var(--zoom, 1));
    border-radius: var(--radius-pill);
    background: var(--color-accent);
    opacity: 0;
    transition: opacity var(--duration-fast) var(--ease-out);
  }

  .vertical .line {
    width: calc(4px / var(--zoom, 1));
    height: 100%;
  }

  .divider:hover .line,
  .divider.dragging .line {
    opacity: 1;
  }

  .label {
    position: absolute;
    padding: 2px var(--space-2);
    border-radius: var(--radius-pill);
    background: var(--color-accent);
    color: var(--color-ink-inverse);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    scale: calc(1 / var(--zoom, 1));
    pointer-events: none;
  }
</style>
