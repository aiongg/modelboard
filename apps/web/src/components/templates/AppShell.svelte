<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import ResizeHandle from '../atoms/ResizeHandle.svelte';
  import { ZOOM_STAGE_ATTR } from '../../lib/actions/zoom.ts';

  interface Props {
    /** The side nav toggle, fixed at the window's top-left whether the nav shows or not. */
    navToggle: Snippet;
    /** The side nav; its top row leaves room for the toggle at its start. */
    nav: Snippet;
    navShown: boolean;
    navWidth: number;
    /** Drag behaviour of the side nav's right edge. */
    navResize: Attachment<HTMLElement>;
    /** One line across the main column and the context rail (task header, board top bar). */
    header?: Snippet | undefined;
    /** The context rail, right of the main column and under the header. */
    rail?: Snippet | undefined;
    railShown?: boolean;
    railWidth?: number;
    /** Drag behaviour of the context rail's left edge. */
    railResize?: Attachment<HTMLElement> | undefined;
    /**
     * Covers the main column and the rail under the header while set; both stay mounted,
     * hidden, so their scroll positions and drafts stay.
     */
    cover?: Snippet | undefined;
    /** The main column. */
    children: Snippet;
    /** Dialogs and overlay routes. */
    overlays?: Snippet | undefined;
  }

  let {
    navToggle,
    nav,
    navShown,
    navWidth,
    navResize,
    header,
    rail,
    railShown = false,
    railWidth = 0,
    railResize,
    cover,
    children,
    overlays,
  }: Props = $props();
</script>

<div class="shell" class:nav-hidden={!navShown}>
  <div class="toggle">{@render navToggle()}</div>
  {#if navShown}
    <aside class="nav" style:width="{navWidth}px" aria-label="Navigation">
      {@render nav()}
      <ResizeHandle edge="e" attach={navResize} />
    </aside>
  {/if}
  <div class="stage" {...{ [ZOOM_STAGE_ATTR]: '' }}>
    {#if header}
      <header class="header" data-shell-header>{@render header()}</header>
    {/if}
    <div class="body" data-shell-strip>
      <main class="main" class:covered={cover !== undefined} inert={cover !== undefined}>
        {@render children()}
      </main>
      {#if rail && railShown}
        <aside
          class="rail"
          class:covered={cover !== undefined}
          inert={cover !== undefined}
          style:width="{railWidth}px"
          aria-label="Context"
        >
          {@render rail()}
          {#if railResize}<ResizeHandle edge="w" attach={railResize} />{/if}
        </aside>
      {/if}
      {#if cover}<section class="cover">{@render cover()}</section>{/if}
    </div>
  </div>
  {@render overlays?.()}
</div>

<style>
  /*
   * Pages read --shell-start-inset to keep the start of their header clear of the toggle while
   * the side nav is hidden; --shell-header-height is the height of every header row, the side
   * nav's top row included, so they line up.
   */
  .shell {
    --shell-header-height: var(--header-height);
    --shell-start-inset: 0px;
    position: relative;
    display: flex;
    height: 100%;
    background: var(--color-surface);
  }

  .shell.nav-hidden {
    --shell-start-inset: calc(var(--control-size-sm) + var(--space-2) * 2);
  }

  .toggle {
    position: absolute;
    top: calc(var(--safe-top) + (var(--header-height) - var(--control-size-sm)) / 2);
    left: calc(var(--safe-left) + var(--space-2));
    z-index: calc(var(--z-topbar) + 1);
  }

  .nav {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: none;
    min-width: 0;
    padding-top: var(--safe-top);
    padding-left: var(--safe-left);
    border-right: 1px solid var(--color-border);
    background: var(--color-surface);
  }

  .stage {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    padding-top: var(--safe-top);
  }

  .header {
    display: flex;
    align-items: center;
    flex: none;
    height: var(--header-height);
    padding-left: var(--shell-start-inset);
    box-shadow: inset 0 -1px var(--color-border);
  }

  .body {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .main {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;
  }

  .rail {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: none;
    min-width: 0;
    overflow: auto;
    padding-right: var(--safe-right);
    box-shadow: inset 1px 0 var(--color-border);
  }

  .covered {
    visibility: hidden;
  }

  .cover {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    padding-right: var(--safe-right);
    background: var(--color-surface);
  }
</style>
