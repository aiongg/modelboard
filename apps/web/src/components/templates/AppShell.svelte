<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** Left of everything, full height: the navigation while pinned. */
    nav?: Snippet | undefined;
    /** Left end of the top bar: the menu and search buttons. */
    start?: Snippet | undefined;
    /** The workspace tabs or switcher, filling the rest of the top bar. */
    tabs: Snippet;
    /** Right end of the top bar. */
    end?: Snippet | undefined;
    /** The page below the top bar. */
    children: Snippet;
    /** Covers the top bar and page, which stay mounted beneath: a tab other than the board. */
    screen?: Snippet | undefined;
    /** Under everything: small screens' tab bar. */
    bottom?: Snippet | undefined;
    /** Drawers and dialogs. */
    overlays?: Snippet;
  }

  let { nav, start, tabs, end, children, screen, bottom, overlays }: Props = $props();
</script>

<div class="shell">
  {@render nav?.()}
  <div class="column">
    <div class="stage" class:above-bar={bottom !== undefined}>
      <header class="topbar" class:beside-nav={nav !== undefined}>
        {#if start}<div class="start">{@render start()}</div>{/if}
        {@render tabs()}
        {#if end}<div class="end">{@render end()}</div>{/if}
      </header>
      <main class="content">{@render children()}</main>
      {#if screen}<div class="screen">{@render screen()}</div>{/if}
    </div>
    {@render bottom?.()}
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

  .stage {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

  /* The bar below takes the bottom safe area. */
  .above-bar {
    --safe-bottom: 0px;
  }

  .screen {
    position: absolute;
    inset: 0;
    z-index: calc(var(--z-topbar) + 1);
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

  .end {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: none;
    margin-left: auto;
  }

  .content {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
</style>
