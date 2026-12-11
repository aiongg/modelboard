<script module lang="ts">
  import DOMPurify from 'dompurify';
  import { Marked } from 'marked';

  const escapeHtml = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // Raw HTML in the source is shown as text, never rendered.
  const marked = new Marked({
    gfm: true,
    renderer: {
      html: ({ text }) => escapeHtml(text),
    },
  });

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });

  /** Markdown to sanitised HTML; links open in a new tab. */
  const render = (source: string): string =>
    DOMPurify.sanitize(marked.parse(source, { async: false }), { USE_PROFILES: { html: true } });
</script>

<script lang="ts">
  interface Props {
    source: string;
  }

  let { source }: Props = $props();

  const html = $derived(render(source));
</script>

<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised by DOMPurify above -->
<div class="markdown">{@html html}</div>

<style>
  .markdown {
    min-width: 0;
    overflow-wrap: anywhere;
    line-height: 1.55;
  }

  .markdown :global(> :first-child) {
    margin-top: 0;
  }

  .markdown :global(> :last-child) {
    margin-bottom: 0;
  }

  .markdown :global(p),
  .markdown :global(ul),
  .markdown :global(ol),
  .markdown :global(pre),
  .markdown :global(blockquote),
  .markdown :global(table) {
    margin: 0 0 var(--space-2);
  }

  .markdown :global(h1),
  .markdown :global(h2),
  .markdown :global(h3),
  .markdown :global(h4) {
    margin: var(--space-3) 0 var(--space-1);
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .markdown :global(h1) {
    font-size: 1.1rem;
  }

  .markdown :global(ul),
  .markdown :global(ol) {
    padding-left: 1.4em;
  }

  .markdown :global(li + li) {
    margin-top: 2px;
  }

  .markdown :global(a) {
    color: var(--color-accent);
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .markdown :global(code) {
    padding: 1px 4px;
    border-radius: 4px;
    background: var(--color-surface-hover);
    font-family: var(--font-mono);
    font-size: 0.86em;
  }

  .markdown :global(pre) {
    overflow-x: auto;
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-code-bg);
    line-height: 1.45;
  }

  .markdown :global(pre code) {
    padding: 0;
    background: none;
    font-size: var(--text-xs);
    white-space: pre;
  }

  .markdown :global(blockquote) {
    padding-left: var(--space-3);
    border-left: 3px solid var(--color-border-strong);
    color: var(--color-ink-muted);
  }

  .markdown :global(table) {
    display: block;
    overflow-x: auto;
    border-collapse: collapse;
    font-size: var(--text-sm);
  }

  .markdown :global(th),
  .markdown :global(td) {
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--color-border);
    text-align: left;
  }

  .markdown :global(hr) {
    border: 0;
    border-top: 1px solid var(--color-border);
  }
</style>
