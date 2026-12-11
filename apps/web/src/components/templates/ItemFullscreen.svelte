<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fitVisualViewport } from '../../lib/actions/visualViewport.ts';

  interface Props {
    /** The item, header included; it fills the visible screen. */
    children: Snippet;
    /** Replaces the surface colour, safe areas included. */
    background?: string | undefined;
  }

  let { children, background }: Props = $props();
</script>

<div class="fullscreen" data-item-fullscreen style:background {@attach fitVisualViewport}>
  {@render children()}
</div>

<style>
  /* Covers the board; follows the visual viewport so the bottom edge stays above the keyboard. */
  .fullscreen {
    --keyboard-safe-bottom: var(--safe-bottom);
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    z-index: calc(var(--z-topbar) + 1);
    display: flex;
    flex-direction: column;
    height: 100dvh;
    padding: var(--safe-top) var(--safe-right) 0 var(--safe-left);
    background: var(--color-surface);
  }

  .fullscreen:global([data-keyboard]) {
    --keyboard-safe-bottom: 0px;
  }
</style>
