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
    /** Along the top, clear of the board's windows and tools. */
    banner?: Snippet;
    /** Short-lived message with an action, bottom centre (e.g. Undo). */
    toast?: Snippet;
  }

  let { canvas, rail, status, notice, banner, toast }: Props = $props();
</script>

<div class="layout">
  {@render canvas()}
  {#if banner}
    <div class="banner">{@render banner()}</div>
  {/if}
  <div class="rail">{@render rail()}</div>
  <div class="status">{@render status()}</div>
  {#if toast}
    <div class="toast">{@render toast()}</div>
  {/if}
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
  .toast,
  .notice,
  .banner {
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

  .toast {
    left: 50%;
    bottom: calc(var(--space-3) + var(--safe-bottom));
    translate: -50% 0;
    display: flex;
  }

  .banner {
    top: var(--space-3);
    right: calc(var(--space-3) + var(--safe-right));
    left: calc(var(--space-3) + var(--safe-left));
    display: flex;
    justify-content: center;
  }

  .notice {
    inset: 0;
    display: grid;
    place-items: center;
  }
</style>
