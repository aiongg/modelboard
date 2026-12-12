<script lang="ts">
  import type { Rect } from '@modelboard/shared';
  import type { SlotDropAction } from '../../lib/core/slotLayout.ts';

  interface Props {
    /** The slot, hole or cell under the pointer, in world coordinates. */
    area: Rect;
    /** Where the window lands. */
    landing: Rect;
    action: SlotDropAction;
    zoom: number;
    z: number;
  }

  let { area, landing, action, zoom, z }: Props = $props();

  const LABELS: Readonly<Record<SlotDropAction, string>> = {
    split: 'Split',
    tab: 'Add as tab',
    fill: 'Fill',
  };
</script>

<div class="zones" aria-hidden="true" style:z-index={z} style:--zoom={zoom}>
  <div
    class="area"
    style:translate="{area.x}px {area.y}px"
    style:width="{area.width}px"
    style:height="{area.height}px"
  ></div>
  <div
    class="landing"
    style:translate="{landing.x}px {landing.y}px"
    style:width="{landing.width}px"
    style:height="{landing.height}px"
  >
    <span class="label">{LABELS[action]}</span>
  </div>
</div>

<!-- Sizes are in screen pixels. -->
<style>
  .zones {
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
  }

  .area,
  .landing {
    position: absolute;
    left: 0;
    top: 0;
    border-radius: var(--radius-window);
  }

  .area {
    outline: calc(2px / var(--zoom, 1)) dashed var(--color-accent);
    outline-offset: calc(-2px / var(--zoom, 1));
  }

  .landing {
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--color-accent) 24%, transparent);
    outline: calc(2px / var(--zoom, 1)) solid var(--color-accent);
    outline-offset: calc(-2px / var(--zoom, 1));
    transition:
      translate var(--duration-fast) var(--ease-out),
      width var(--duration-fast) var(--ease-out),
      height var(--duration-fast) var(--ease-out);
  }

  .label {
    padding: 2px var(--space-2);
    border-radius: var(--radius-pill);
    background: var(--color-accent);
    color: var(--color-ink-inverse);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    white-space: nowrap;
    scale: calc(1 / var(--zoom, 1));
  }
</style>
