<script lang="ts">
  import Markdown from '../atoms/Markdown.svelte';

  interface Props {
    /** The Markdown below the note's title. */
    source: string;
    /** The note has no text at all. */
    empty: boolean;
  }

  let { source, empty }: Props = $props();
</script>

<div class="note-markdown">
  {#if empty}
    <p class="empty">Type something…</p>
  {:else}
    <Markdown {source} />
  {/if}
</div>

<style>
  /* Spacing and headings as GitHub renders Markdown. */
  .note-markdown :global(.markdown) {
    line-height: 1.6;
  }

  .note-markdown :global(.markdown :is(p, ul, ol, pre, .code-block, blockquote, table, hr)) {
    margin: 0 0 1em;
  }

  .note-markdown :global(.markdown :is(ul, ol) :is(ul, ol)) {
    margin: 0.25em 0 0;
  }

  .note-markdown :global(.markdown ul) {
    list-style-type: disc;
  }

  .note-markdown :global(.markdown ul ul) {
    list-style-type: circle;
  }

  .note-markdown :global(.markdown :is(ul, ol)) {
    padding-left: 2em;
  }

  .note-markdown :global(.markdown li + li) {
    margin-top: 0.25em;
  }

  .note-markdown :global(.markdown li > p) {
    margin: 1em 0 0.5em;
  }

  .note-markdown :global(.markdown li:has(> input[type='checkbox'])) {
    list-style: none;
  }

  .note-markdown :global(.markdown li > input[type='checkbox']) {
    margin: 0 0.4em 0 -1.5em;
  }

  .note-markdown :global(.markdown :is(h1, h2, h3, h4, h5, h6)) {
    margin: 1.5em 0 0.75em;
    font-weight: 600;
    line-height: 1.25;
  }

  .note-markdown :global(.markdown h1) {
    font-size: 1.6em;
  }

  .note-markdown :global(.markdown h2) {
    font-size: 1.35em;
  }

  .note-markdown :global(.markdown :is(h1, h2)) {
    padding-bottom: 0.3em;
    border-bottom: 1px solid var(--note-grip-hover);
  }

  .note-markdown :global(.markdown h3) {
    font-size: 1.15em;
  }

  .note-markdown :global(.markdown :is(h4, h5, h6)) {
    font-size: 1em;
  }

  .note-markdown :global(.markdown > :first-child) {
    margin-top: 0;
  }

  .note-markdown :global(.markdown > :last-child) {
    margin-bottom: 0;
  }

  .note-markdown :global(.markdown a) {
    color: var(--color-accent);
  }

  .note-markdown :global(.markdown code),
  .note-markdown :global(.markdown pre) {
    background: var(--note-grip);
  }

  .note-markdown :global(.markdown pre) {
    padding: var(--space-3) var(--space-4);
    border: 0;
  }

  .note-markdown :global(.markdown pre code) {
    background: none;
  }

  .note-markdown :global(.markdown blockquote) {
    padding-left: 1em;
    border-left: 0.25em solid var(--note-grip-hover);
    color: inherit;
    opacity: 0.75;
  }

  .note-markdown :global(.markdown :is(th, td)) {
    padding: 6px 13px;
    border-color: var(--note-grip-hover);
  }

  .note-markdown :global(.markdown hr) {
    border-top: 2px solid var(--note-grip-hover);
  }

  .empty {
    margin: 0;
    opacity: 0.4;
  }
</style>
