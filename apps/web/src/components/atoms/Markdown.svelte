<script module lang="ts">
  import DOMPurify from 'dompurify';
  import { Marked } from 'marked';
  import { codeBlock, escapeHtml, labelledTable, marked } from './markdownParser.ts';
  import type { TaskId } from '@modelboard/shared';
  import { TASK_KEY } from '../../lib/core/catchup.ts';
  import { findFileRefs, type FileRef } from '../../lib/core/fileRefs.ts';

  const escapeAttr = (text: string): string => escapeHtml(text).replace(/"/g, '&quot;');

  /**
   * A parser that turns file names in inline code and plain text into links (`data-file-path`,
   * `data-file-line`), as `linkFile` resolves them. Code blocks and existing links stay as they are.
   */
  const fileLinkingMarked = (
    linkFile: (text: string) => FileRef | null,
    linkTask: ((key: string) => TaskId | null) | undefined,
  ): Marked => {
    let inLink = 0;
    const anchor = (ref: FileRef, inner: string): string =>
      `<a href="#" data-file-path="${escapeAttr(ref.path)}"${
        ref.line === undefined ? '' : ` data-file-line="${String(ref.line)}"`
      }>${inner}</a>`;
    const taskAnchor = (id: TaskId, inner: string): string =>
      `<a href="#" data-task-id="${escapeAttr(id)}">${inner}</a>`;
    /** Links in `text`, in order: files, and task keys the page can resolve. */
    const linksIn = (text: string): { start: number; end: number; html: string }[] => {
      const found: { start: number; end: number; html: string }[] = [];
      for (const match of findFileRefs(text)) {
        const ref = linkFile(match.text);
        if (ref)
          found.push({
            start: match.start,
            end: match.end,
            html: anchor(ref, escapeHtml(match.text)),
          });
      }
      if (linkTask) {
        for (const match of text.matchAll(TASK_KEY)) {
          const id = linkTask(match[0]);
          if (id === null) continue;
          const start = match.index;
          const end = start + match[0].length;
          if (found.some((f) => start < f.end && end > f.start)) continue;
          found.push({ start, end, html: taskAnchor(id, escapeHtml(match[0])) });
        }
      }
      return found.sort((a, b) => a.start - b.start);
    };
    return new Marked({
      gfm: true,
      renderer: {
        html: ({ text }) => escapeHtml(text),
        code: codeBlock,
        table(token) {
          return labelledTable(this.parser, token);
        },
        link(token) {
          const url = escapeAttr(token.href);
          const title = token.title ? ` title="${escapeAttr(token.title)}"` : '';
          inLink += 1;
          try {
            const inner = token.autolink
              ? escapeHtml(token.text)
              : this.parser.parseInline(token.tokens);
            return `<a href="${url}"${title}>${inner}</a>`;
          } finally {
            inLink -= 1;
          }
        },
        codespan({ text }) {
          const ref = inLink === 0 ? linkFile(text) : null;
          const code = `<code>${escapeHtml(text)}</code>`;
          if (ref) return anchor(ref, code);
          const taskId =
            inLink === 0 && /^[A-Z]{2,4}-[1-9]\d*(?:\.[1-9]\d*)*$/.test(text)
              ? linkTask?.(text)
              : null;
          return taskId ? taskAnchor(taskId, code) : code;
        },
        text(token) {
          if (inLink > 0 || 'tokens' in token) return false;
          if ('escaped' in token && token.escaped) return false;
          let html = '';
          let at = 0;
          for (const link of linksIn(token.text)) {
            html += escapeHtml(token.text.slice(at, link.start)) + link.html;
            at = link.end;
          }
          return html + escapeHtml(token.text.slice(at));
        },
      },
    });
  };

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (
      node.tagName === 'A' &&
      (node.hasAttribute('data-file-path') || node.hasAttribute('data-task-id'))
    ) {
      node.setAttribute('href', '#');
    } else if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });

  /** Markdown to sanitised HTML; links open in a new tab. */
  const render = (parser: Marked, source: string): string =>
    DOMPurify.sanitize(parser.parse(source, { async: false }), { USE_PROFILES: { html: true } });
</script>

<script lang="ts">
  interface Props {
    source: string;
    /** Resolves a file name in the text to a project path; null when it is not a file here. */
    linkFile?: ((text: string) => FileRef | null) | undefined;
    /** A file link was activated. */
    onOpenFile?: ((ref: FileRef) => void) | undefined;
    /** Resolves a task key (`MD-58`) in the text to a task; null when it is not one here. */
    linkTask?: ((key: string) => TaskId | null) | undefined;
    /** A task link was activated. */
    onOpenTask?: ((id: TaskId) => void) | undefined;
  }

  let { source, linkFile, onOpenFile, linkTask, onOpenTask }: Props = $props();

  const parser = $derived(
    linkFile || linkTask ? fileLinkingMarked(linkFile ?? (() => null), linkTask) : marked,
  );
  const html = $derived(render(parser, source));

  async function copyCode(button: Element) {
    const code = button.parentElement?.querySelector('code')?.textContent;
    if (code === undefined) return;
    try {
      await navigator.clipboard.writeText(code.replace(/\n$/, ''));
    } catch {
      return; // The browser refused; the button stays as it was.
    }
    const label = (text: string) => {
      button.setAttribute('aria-label', text);
      button.setAttribute('title', text);
    };
    button.setAttribute('data-copied', '');
    label('Copied');
    setTimeout(() => {
      button.removeAttribute('data-copied');
      label('Copy code');
    }, 1500);
  }

  function onClick(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const copy = event.target.closest('button[data-copy-code]');
    if (copy) {
      void copyCode(copy);
      return;
    }
    const taskLink = event.target.closest('a[data-task-id]');
    const taskId = taskLink?.getAttribute('data-task-id');
    if (taskId !== null && taskId !== undefined) {
      event.preventDefault();
      onOpenTask?.(taskId as TaskId);
      return;
    }
    const link = event.target.closest('a[data-file-path]');
    const path = link?.getAttribute('data-file-path');
    if (!link || path === null || path === undefined) return;
    event.preventDefault();
    const line = link.getAttribute('data-file-line');
    onOpenFile?.(line === null ? { path } : { path, line: Number(line) });
  }
</script>

<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised by DOMPurify above -->
<div class="markdown" onclick={onClick} role="presentation">{@html html}</div>

<style>
  .markdown {
    container-type: inline-size;
    min-width: 0;
    overflow-wrap: anywhere;
    line-height: 1.4;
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
  .markdown :global(.code-block),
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
    font-size: 1.15em;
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

  .markdown :global(.code-block) {
    position: relative;
  }

  /* The wrapper carries the block's margin. */
  .markdown :global(.code-block > pre:only-of-type) {
    margin: 0;
  }

  /* Room to scroll the end of a long line out from under the button. */
  .markdown :global(.code-block code) {
    display: inline-block;
    min-width: 100%;
    padding-right: 2.5rem;
  }

  .markdown :global([data-copy-code]) {
    position: absolute;
    top: 4px;
    right: 4px;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink-muted);
    cursor: pointer;
    user-select: none;
  }

  .markdown :global([data-copy-code]:hover) {
    color: var(--color-ink);
  }

  .markdown :global([data-copy-code]::before) {
    content: '';
    width: 16px;
    height: 16px;
    background: currentColor;
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect width='14' height='14' x='8' y='8' rx='2'/%3E%3Cpath d='M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'/%3E%3C/svg%3E")
      center / contain no-repeat;
  }

  .markdown :global([data-copy-code][data-copied]::before) {
    mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E");
  }

  .markdown :global(blockquote) {
    padding-left: var(--space-3);
    border-left: 3px solid var(--color-border-strong);
    color: var(--color-ink-muted);
  }

  .markdown :global(table) {
    display: block;
    max-width: 100%;
    overflow-x: auto;
    border-collapse: collapse;
    font-size: var(--text-sm);
  }

  .markdown :global(th),
  .markdown :global(td) {
    /* The container's `overflow-wrap: anywhere` would squeeze a column to single letters;
       the table scrolls sideways instead. */
    min-width: 7em;
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--color-border);
    overflow-wrap: normal;
    text-align: left;
    word-break: normal;
  }

  /* On narrow containers each row stacks: first cell bold, the others as "Header: value". */
  @container (max-width: 600px) {
    .markdown :global(table),
    .markdown :global(tbody),
    .markdown :global(tr),
    .markdown :global(td) {
      display: block;
    }

    .markdown :global(thead) {
      display: none;
    }

    .markdown :global(tr) {
      padding: var(--space-2) 0;
      border-top: 1px solid var(--color-border);
    }

    .markdown :global(tbody tr:first-child) {
      border-top: 0;
    }

    .markdown :global(td) {
      min-width: 0;
      padding: 1px 0;
      border: 0;
    }

    .markdown :global(td:first-child) {
      font-weight: var(--weight-medium);
    }

    .markdown :global(td:not(:first-child)[data-label]:not([data-label=''])::before) {
      content: attr(data-label) ': ';
      color: var(--color-ink-muted);
    }
  }

  .markdown :global(hr) {
    border: 0;
    border-top: 1px solid var(--color-border);
  }
</style>
