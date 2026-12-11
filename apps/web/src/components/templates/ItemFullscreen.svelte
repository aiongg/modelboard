<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fitVisualViewport } from '../../lib/actions/visualViewport.ts';

  interface Props {
    /** The item, header included; it fills the visible screen. */
    children: Snippet;
    /** Under the item, hidden while the on-screen keyboard is up: small screens' tab bar. */
    footer?: Snippet | undefined;
    /** Replaces the surface colour, safe areas included. */
    background?: string | undefined;
  }

  let { children, footer, background }: Props = $props();
</script>

<div
  class="fullscreen"
  class:with-footer={footer !== undefined}
  data-item-fullscreen
  style:background
  {@attach fitVisualViewport}
>
  {@render children()}
  {#if footer}<div class="footer">{@render footer()}</div>{/if}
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

  .fullscreen:global([data-keyboard]),
  .with-footer {
    --keyboard-safe-bottom: 0px;
  }

  .footer {
    display: flex;
    flex-direction: column;
    flex: none;
    margin: 0 calc(-1 * var(--safe-right)) 0 calc(-1 * var(--safe-left));
  }

  .fullscreen:global([data-keyboard]) .footer {
    display: none;
  }
</style>
