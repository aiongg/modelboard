<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** Left of everything, full height: the navigation while pinned. */
    nav?: Snippet | undefined;
    /** Left end of the top bar: the menu button. */
    start: Snippet;
    /** The workspace tabs, filling the rest of the top bar. */
    tabs: Snippet;
    /** The page below the top bar. */
    children: Snippet;
    /** Drawers and dialogs. */
    overlays?: Snippet;
  }

  let { nav, start, tabs, children, overlays }: Props = $props();
</script>

<div class="shell">
  {@render nav?.()}
  <div class="column">
    <header class="topbar" class:beside-nav={nav !== undefined}>
      <div class="start">{@render start()}</div>
      {@render tabs()}
    </header>
    <main class="content">{@render children()}</main>
  </div>
  {#if overlays}{@render overlays()}{/if}
</div>

<style>
  .shell {
    display: flex;
    height: 100%;
  }

  .column {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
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

  .topbar.beside-nav {
    padding-left: var(--space-2);
  }

  .start {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: none;
  }

  .start:empty {
    display: none;
  }

  .content {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
</style>
