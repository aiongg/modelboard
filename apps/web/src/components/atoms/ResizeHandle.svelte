<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import type { ResizeEdge } from '../../lib/core/windowGeometry.ts';

  interface Props {
    edge: ResizeEdge;
    /** Drag behaviour, attached to the handle. */
    attach: Attachment<HTMLElement>;
  }

  let { edge, attach }: Props = $props();
</script>

<!-- Pointer-only: keyboard users resize through the window's own controls. -->
<div class="handle {edge}" data-pan-ignore aria-hidden="true" {@attach attach}></div>

<style>
  /* Sizes are divided by the board zoom so the hit area stays the same on screen. */
  .handle {
    --hit: calc(10px / var(--zoom, 1));
    --corner: calc(18px / var(--zoom, 1));
    position: absolute;
    z-index: 2;
    touch-action: none;
  }

  @media (pointer: coarse) {
    .handle {
      --hit: calc(20px / var(--zoom, 1));
      --corner: calc(32px / var(--zoom, 1));
    }
  }

  .n,
  .s {
    left: calc(var(--corner) / 2);
    right: calc(var(--corner) / 2);
    height: var(--hit);
    cursor: ns-resize;
  }

  .e,
  .w {
    top: calc(var(--corner) / 2);
    bottom: calc(var(--corner) / 2);
    width: var(--hit);
    cursor: ew-resize;
  }

  .n {
    top: calc(var(--hit) / -2);
  }

  .s {
    bottom: calc(var(--hit) / -2);
  }

  .e {
    right: calc(var(--hit) / -2);
  }

  .w {
    left: calc(var(--hit) / -2);
  }

  .ne,
  .nw,
  .se,
  .sw {
    width: var(--corner);
    height: var(--corner);
  }

  .ne {
    top: calc(var(--corner) / -2);
    right: calc(var(--corner) / -2);
    cursor: nesw-resize;
  }

  .sw {
    bottom: calc(var(--corner) / -2);
    left: calc(var(--corner) / -2);
    cursor: nesw-resize;
  }

  .nw {
    top: calc(var(--corner) / -2);
    left: calc(var(--corner) / -2);
    cursor: nwse-resize;
  }

  .se {
    bottom: calc(var(--corner) / -2);
    right: calc(var(--corner) / -2);
    cursor: nwse-resize;
  }
</style>
