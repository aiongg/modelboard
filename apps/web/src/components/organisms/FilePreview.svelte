<script lang="ts">
  import FileCode from '@lucide/svelte/icons/file-code';
  import { untrack } from 'svelte';
  import { tap } from '../../lib/actions/tap.ts';
  import { whenVisible } from '../../lib/actions/visible.ts';
  import { fileTitle, firstLines, formatBytes } from '../../lib/core/files.ts';
  import Icon from '../atoms/Icon.svelte';
  import type { WindowControls, WorkspaceFilesActions, WorkspaceFilesData } from '../types.ts';

  interface Props {
    files: WorkspaceFilesData;
    actions: WorkspaceFilesActions;
    path: string;
    rootName: string;
    /** From the `BoardWindow` around the file. */
    controls: WindowControls;
    /** A tap (not a drag): open the file full screen. */
    onOpen: () => void;
  }

  let { files, actions, path, rootName, controls, onOpen }: Props = $props();

  const PREVIEW_LINES = 60;

  let seen = $state(false);

  const file = $derived(files.file(path));
  const isDir = $derived(file.data?.kind === 'dir');
  const content = $derived(file.data?.kind === 'file' ? file.data.content : null);
  const entries = $derived(isDir ? (files.listings.get(path) ?? null) : null);
  const failed = $derived(file.error ?? (isDir ? (files.listErrors.get(path) ?? null) : null));

  // Reads once the preview is on screen, and again when the window shows another path.
  $effect(() => {
    if (!seen) return;
    const target = path;
    untrack(() => {
      actions.onLoad(target);
    });
  });

  // A read dropped from memory is made again, once per path.
  let reloaded: string | null = null;
  $effect(() => {
    if (!seen || file.data !== null || file.loading || file.error !== null) return;
    if (reloaded === path) return;
    const target = path;
    reloaded = target;
    untrack(() => {
      actions.onLoad(target);
    });
  });

  // A folder shows its entries.
  $effect(() => {
    if (!seen || !isDir) return;
    const target = path;
    untrack(() => {
      actions.onList(target);
    });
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
        <img class="image" src={files.rawUrl(path)} alt={path} />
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
