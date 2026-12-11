<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fitVisualViewport } from '../../lib/actions/visualViewport.ts';

  interface Props {
    /** The chat, header and composer included; it fills the visible screen. */
    children: Snippet;
  }

  let { children }: Props = $props();
</script>

<div class="fullscreen" {@attach fitVisualViewport}>
  {@render children()}
</div>

<style>
  /* Covers the board; follows the visual viewport so the composer stays above the keyboard. */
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
