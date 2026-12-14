<script lang="ts">
  import type { FileRef } from '../../lib/core/fileRefs.ts';
  import Markdown from '../atoms/Markdown.svelte';

  interface Props {
    text: string;
    /** The key of the task that asked for this one; null when the owner did. */
    from: string | null;
    /** In place of "Brief" or "Brief from <key>". */
    label?: string | undefined;
    linkFile?: ((text: string) => FileRef | null) | undefined;
    onOpenFile?: ((ref: FileRef) => void) | undefined;
  }

  let { text, from, label, linkFile, onOpenFile }: Props = $props();

  let open = $state(false);
  /** Runs past the clamp, so it needs "Show more". */
  let long = $state(false);
  let body: HTMLDivElement | undefined = $state();

  $effect(() => {
    const el = body;
    if (!el) return;
    const measure = () => {
      long = el.scrollHeight > el.clientHeight + 1;
    };
    // The clamp fixes the box's own height, so the content's size changes are what count.
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    measure();
    return () => {
      observer.disconnect();
    };
  });
</script>

<section class="brief" aria-label="Brief">
  <span class="label">{label ?? (from ? `Brief from ${from}` : 'Brief')}</span>
  <div class="body" class:clamp={!open} class:faded={!open && long} bind:this={body}>
    <Markdown source={text} {linkFile} {onOpenFile} />
  </div>
  {#if open || long}
    <button
      type="button"
      class="more"
      aria-expanded={open}
      onclick={() => {
        open = !open;
      }}
    >
      {open ? 'Show less' : 'Show more'}
    </button>
  {/if}
</section>

<style>
  .brief {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 0 var(--space-1);
  }

  .label {
    margin-bottom: 2px;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .body {
    align-self: stretch;
  }

  /* Six lines of the Markdown's 1.4 line height. */
  .clamp {
    max-height: 8.4em;
    overflow: hidden;
  }

  .faded {
    mask-image: linear-gradient(to bottom, #000 70%, transparent);
  }

  .more {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: 0;
    margin-bottom: calc(-1 * var(--space-3));
    border: 0;
    background: transparent;
    color: var(--color-accent);
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .more:hover {
    text-decoration: underline;
  }
</style>
