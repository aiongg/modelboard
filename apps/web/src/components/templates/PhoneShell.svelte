<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import ItemFullscreen from './ItemFullscreen.svelte';

  /**
   * Small screens: the home screen, and a view (task, chat, Closed) full screen over it with a
   * top bar. A task's context rail covers the view while it shows; the view stays mounted
   * beneath, so its scroll position and draft stay as they were.
   */
  interface Props {
    /** The home screen; it stays mounted, as it was, while a view covers it. */
    home: Snippet;
    /** The view over home; undefined: home shows. */
    view?: Snippet | undefined;
    /** The view's top bar. */
    header?: Snippet | undefined;
    /** The task's context rail, over the view while `railShown`. */
    rail?: Snippet | undefined;
    railShown?: boolean;
    /** Covers the view and the rail under the top bar while set; both stay mounted beneath. */
    cover?: Snippet | undefined;
    /** A gesture on the view, e.g. a swipe to the next pinned task. */
    gesture?: Attachment<HTMLElement> | undefined;
    /** Dialogs and overlay routes. */
    overlays?: Snippet | undefined;
  }

  let { home, view, header, rail, railShown = false, cover, gesture, overlays }: Props = $props();

  const railCovers = $derived(rail !== undefined && railShown);
  const covered = $derived(cover !== undefined);
</script>

<div class="home" inert={view !== undefined}>{@render home()}</div>

{#if view}
  <ItemFullscreen>
    <header class="bar" data-shell-header>{@render header?.()}</header>
    <div class="body" data-shell-strip {@attach gesture}>
      <main class="main" class:hidden={railCovers || covered} inert={railCovers || covered}>
        {@render view()}
      </main>
      {#if railCovers}
        <section class="rail" class:hidden={covered} inert={covered} aria-label="Context">
          {@render rail?.()}
        </section>
      {/if}
      {#if cover}<section class="cover">{@render cover()}</section>{/if}
    </div>
  </ItemFullscreen>
{/if}

{@render overlays?.()}

<style>
  .home {
    position: fixed;
    inset: 0;
    display: flex;
    flex-direction: column;
    padding: var(--safe-top) var(--safe-right) 0 var(--safe-left);
    background: var(--color-surface);
  }

  .bar {
    display: flex;
    align-items: center;
    flex: none;
    gap: var(--space-1);
    min-height: var(--header-height);
    padding-left: var(--space-1);
    box-shadow: inset 0 -1px var(--color-border);
  }

  .body {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
    background: var(--color-surface);
  }

  .main {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;
  }

  /* Hidden, not removed: the chat and the rail keep their scroll positions under what covers them. */
  .hidden {
    visibility: hidden;
  }

  .cover {
    display: flex;
    flex-direction: column;
    padding-bottom: var(--safe-bottom);
  }

  .rail,
  .cover {
    position: absolute;
    inset: 0;
    background: var(--color-surface);
  }

  .rail {
    display: flex;
    flex-direction: column;
    overflow: auto;
    padding-bottom: var(--safe-bottom);
  }
</style>
