<script lang="ts">
  import FileCode from '@lucide/svelte/icons/file-code';
  import { fileMedia, type FileContent, type FileEntry } from '@modelboard/shared';
  import { tap } from '../../lib/actions/tap.ts';
  import { whenVisible } from '../../lib/actions/visible.ts';
  import { fileTitle, firstLines, formatBytes } from '../../lib/core/files.ts';
  import Icon from '../atoms/Icon.svelte';
  import type { FileSource, WindowControls } from '../types.ts';

  interface Props {
    source: FileSource;
    path: string;
    rootName: string;
    /** From the `BoardWindow` around the file. */
    controls: WindowControls;
    /** A tap (not a drag): open the file full screen. */
    onOpen: () => void;
  }

  let { source, path, rootName, controls, onOpen }: Props = $props();

  const PREVIEW_LINES = 60;

  let content = $state<FileContent | null>(null);
  let entries = $state<FileEntry[] | null>(null);
  let failed = $state<string | null>(null);
  let seen = $state(false);

  // Loads once the preview is on screen, and again when the window shows another path.
  $effect(() => {
    if (!seen) return;
    const target = path;
    const media = fileMedia(target);
    let stale = false;
    content = null;
    entries = null;
    failed = null;
    source
      .stat(target)
      .then(async (stat) => {
        if (stat.kind === 'dir') {
          const listed = await source.list(target);
          if (!stale) entries = listed;
        } else if (media) {
          if (!stale) content = { kind: media.kind, size: stat.size, mtime: stat.mtime };
        } else {
          const read = await source.read(target);
          if (!stale) content = read;
        }
      })
      .catch((err: unknown) => {
        if (!stale) failed = err instanceof Error ? err.message : String(err);
      });
    return () => {
      stale = true;
    };
  });
</script>

<!-- A tap anywhere opens the file; a drag pans the board. -->
<article
  class="preview"
  class:dragging={controls.dragging}
  aria-label="File: {path || rootName}"
  {@attach tap(onOpen)}
  {@attach whenVisible(() => (seen = true))}
>
  <div class="content">
    <header class="header">
      <span class="handle"><Icon icon={FileCode} size={16} /></span>
      <span class="title">{fileTitle(path, rootName)}</span>
    </header>
    {#if path !== ''}
      <span class="path">{path}</span>
    {/if}
    <div class="body">
      {#if failed !== null}
        <p class="muted">{failed}</p>
      {:else if entries}
        <ul class="entries">
          {#each entries.slice(0, PREVIEW_LINES) as entry (entry.name)}
            <li>{entry.name}{entry.kind === 'dir' ? '/' : ''}</li>
          {/each}
        </ul>
      {:else if content?.kind === 'text'}
        <pre class="code">{firstLines(content.text ?? '', PREVIEW_LINES)}</pre>
      {:else if content?.kind === 'image'}
        <img class="image" src={source.rawUrl(path)} alt={path} />
      {:else if content}
        <p class="muted">
          {content.kind === 'pdf' ? 'PDF' : 'Binary file'}, {formatBytes(content.size)}
        </p>
      {/if}
    </div>
  </div>
  <button type="button" class="open" onclick={onOpen}>Open file</button>
</article>

<style>
  .preview {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-window);
    background: var(--color-surface);
    color: var(--color-ink);
    box-shadow: var(--shadow-window);
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
  }

  .preview.dragging {
    box-shadow: var(--shadow-dialog);
  }

  .content {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    zoom: var(--board-preview-zoom);
  }

  .header {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    height: var(--window-header-height);
    padding: 0 var(--space-1) 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
  }

  .handle {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    border-radius: var(--radius-sm);
    background: var(--color-surface-active);
  }

  .title,
  .path {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title {
    padding: 0 var(--space-1);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .path {
    flex: none;
    padding: 2px var(--space-3) 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    direction: rtl;
    text-align: left;
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    padding: var(--space-2) var(--space-3);
    pointer-events: none;
  }

  .code,
  .entries {
    margin: 0;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    line-height: 1.5;
  }

  .code {
    white-space: pre;
  }

  .entries {
    padding: 0;
    list-style: none;
  }

  .image {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }

  .muted {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  /* For keyboard and screen-reader users; pointers tap anywhere on the preview. */
  .open {
    position: absolute;
    bottom: var(--space-2);
    right: var(--space-2);
    opacity: 0;
    pointer-events: none;
  }

  .open:focus-visible {
    opacity: 1;
  }
</style>
