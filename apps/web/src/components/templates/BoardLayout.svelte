<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** Full-viewport board surface. */
    canvas: Snippet;
    /** Floating tool rail, vertically centred on the left edge. */
    rail: Snippet;
    /** Bottom-right cluster: sync status, zoom. */
    status: Snippet;
    /** Centred message above everything (loading, errors). */
    notice?: Snippet;
  }

  let { canvas, rail, status, notice }: Props = $props();
</script>

<div class="layout">
  {@render canvas()}
  <div class="rail">{@render rail()}</div>
  <div class="status">{@render status()}</div>
  {#if notice}
    <div class="notice">{@render notice()}</div>
  {/if}
</div>

<style>
  .layout {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }

  .rail,
  .status,
  .notice {
    position: absolute;
    z-index: var(--z-overlay);
    /* Overlay boxes let the canvas receive input; their panels opt back in. */
    pointer-events: none;
  }

  .rail {
    left: calc(var(--space-3) + var(--safe-left));
    top: 50%;
    translate: 0 -50%;
  }

  .status {
    right: calc(var(--space-3) + var(--safe-right));
    bottom: calc(var(--space-3) + var(--safe-bottom));
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .notice {
    inset: 0;
    display: grid;
    place-items: center;
  }
</style>
