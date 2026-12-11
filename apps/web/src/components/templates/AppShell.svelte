<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** Left end of the top bar: menu and history buttons. */
    start: Snippet;
    /** The workspace tabs, filling the rest of the top bar. */
    tabs: Snippet;
    /** The page below the top bar. */
    children: Snippet;
    /** Drawers and dialogs. */
    overlays?: Snippet;
  }

  let { start, tabs, children, overlays }: Props = $props();
</script>

<div class="shell">
  <header class="topbar">
    <div class="start">{@render start()}</div>
    {@render tabs()}
  </header>
  <main class="content">{@render children()}</main>
  {#if overlays}{@render overlays()}{/if}
</div>

<style>
  .shell {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  /* The active tab takes the board colour and covers this bar's bottom line. */
  .topbar {
    position: relative;
    z-index: var(--z-topbar);
    display: flex;
    align-items: stretch;
    gap: var(--space-1);
    flex: none;
    height: calc(var(--topbar-height) + var(--safe-top));
    padding: var(--safe-top) calc(var(--space-2) + var(--safe-right)) 0
      calc(var(--space-2) + var(--safe-left));
    background: var(--color-chrome);
    box-shadow: inset 0 -1px var(--color-border);
  }

  .start {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: none;
  }

  .content {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
</style>
