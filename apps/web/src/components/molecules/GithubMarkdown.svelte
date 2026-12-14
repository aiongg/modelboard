<script lang="ts">
  import NoteMarkdown from './NoteMarkdown.svelte';

  interface Props {
    /** Markdown from GitHub: untrusted, rendered without raw HTML. */
    source: string;
  }

  let { source }: Props = $props();

  let open = $state(false);
  let overflows = $state(false);

  // Past about 12 lines the text shows collapsed with a toggle.
  function measure(node: HTMLElement) {
    const check = () => {
      if (!open) overflows = node.scrollHeight > node.clientHeight + 2;
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }
</script>

<div class="github-markdown">
  <div class="text" class:clamped={!open} {@attach measure}>
    <NoteMarkdown {source} empty={false} />
  </div>
  {#if overflows || open}
    <button
      type="button"
      class="toggle"
      aria-expanded={open}
      onclick={() => {
        open = !open;
      }}
    >
      {open ? 'Show less' : 'Show more'}
    </button>
  {/if}
</div>

<style>
  .github-markdown {
    min-width: 0;
    font-size: var(--text-chat);
  }

  .text {
    min-width: 0;
    overflow-x: hidden;
  }

  /* 12 lines at the Markdown's 1.6 line height. */
  .text.clamped {
    max-height: calc(12 * 1.6em);
    overflow-y: hidden;
  }

  .text :global(.markdown img) {
    max-width: 100%;
    height: auto;
  }

  /* Task boxes show GitHub's state; they are not editable here. */
  .text :global(.markdown input[type='checkbox']) {
    pointer-events: none;
  }

  .toggle {
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-ink-muted);
    font: inherit;
    font-size: var(--text-xs);
    cursor: pointer;
  }
</style>
