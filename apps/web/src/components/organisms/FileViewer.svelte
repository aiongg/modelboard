<script lang="ts">
  import Code from '@lucide/svelte/icons/code';
  import Eye from '@lucide/svelte/icons/eye';
  import FileIcon from '@lucide/svelte/icons/file';
  import FolderIcon from '@lucide/svelte/icons/folder';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import FileSearch from '@lucide/svelte/icons/file-search';
  import Search from '@lucide/svelte/icons/search';
  import {
    FILE_TEXT_MAX_BYTES,
    fileLanguage,
    joinPath,
    parentPath,
    selectionRange,
    type FileSelection,
    type FileContent,
    type FileEntry,
  } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { onVisibility } from '../../lib/actions/visible.ts';
  import { formatBytes, pathCrumbs } from '../../lib/core/files.ts';
  import CodeView from '../atoms/CodeView.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Markdown from '../atoms/Markdown.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import QuickOpen from './QuickOpen.svelte';
  import type { FileSource } from '../types.ts';

  interface Props {
    source: FileSource;
    /** Relative to the workspace folder; `''` is the folder itself. */
    path: string;
    /** 1-based line to highlight. */
    line: number | null;
    /** Lines picked for an agent. */
    selection: FileSelection | null;
    onSelect: (selection: FileSelection | null) => void;
    /** The workspace folder's name, the first crumb. */
    rootName: string;
    /** Opens another file or folder in this viewer. */
    onNavigate: (path: string) => void;
    /** Before the path: a window's grip, a back button. */
    leading?: Snippet;
    /** After the actions: a close button. */
    trailing?: Snippet;
    /** Dragging the header moves the window around the viewer. */
    dragHandle?: Attachment<HTMLElement>;
  }

  let {
    source,
    path,
    line,
    selection,
    onSelect,
    rootName,
    onNavigate,
    leading,
    trailing,
    dragHandle,
  }: Props = $props();

  /** How often an open file is checked for changes. */
  const POLL_MS = 3_000;

  type Shown =
    | { kind: 'dir'; path: string; mtime: number; entries: FileEntry[] }
    | { kind: 'file'; path: string; mtime: number; content: FileContent };

  let shown = $state<Shown | null>(null);
  let error = $state<string | null>(null);
  /** For a file: its folder's listing, shown in place of the file. */
  let folder = $state<{ path: string; entries: FileEntry[] } | null>(null);
  let markdownSource = $state(false);
  let onScreen = $state(true);
  let request = 0;
  let quickOpen = $state(false);
  let codeView = $state<{ openSearch: () => void; clearSelection: () => void }>();

  const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

  async function load(target: string): Promise<void> {
    const ticket = ++request;
    try {
      const stat = await source.stat(target);
      const next: Shown =
        stat.kind === 'dir'
          ? { kind: 'dir', path: target, mtime: stat.mtime, entries: await source.list(target) }
          : {
              kind: 'file',
              path: target,
              mtime: stat.mtime,
              content: await source.read(target),
            };
      if (ticket !== request) return;
      shown = next;
      error = null;
    } catch (err) {
      if (ticket === request) error = message(err);
    }
  }

  // A new path starts over; the old view stays until the new one is there.
  $effect(() => {
    const target = path;
    folder = null;
    markdownSource = false;
    error = null;
    void load(target);
  });

  // While on screen, reloads when the file or folder changes on disk.
  $effect(() => {
    if (!onScreen) return;
    const timer = setInterval(() => {
      const current = shown;
      if (document.visibilityState !== 'visible' || current?.path !== path) return;
      const ticket = request;
      source.stat(current.path).then(
        (stat) => {
          if (ticket === request && stat.mtime !== current.mtime) void load(current.path);
        },
        () => undefined,
      );
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  });

  async function toggleFolder(): Promise<void> {
    if (folder) {
      folder = null;
      return;
    }
    const dir = parentPath(path);
    try {
      const entries = await source.list(dir);
      folder = { path: dir, entries };
    } catch (err) {
      error = message(err);
    }
  }

  function open(dir: string, entry: FileEntry): void {
    folder = null;
    onNavigate(joinPath(dir, entry.name));
  }

  const current = $derived(shown?.path === path ? shown : null);
  const content = $derived(current?.kind === 'file' ? current.content : null);
  const language = $derived(fileLanguage(path));
  const rendersMarkdown = $derived(
    content?.kind === 'text' && language === 'markdown' && !markdownSource,
  );
  const listing = $derived(
    folder ?? (current?.kind === 'dir' ? { path: current.path, entries: current.entries } : null),
  );
  const crumbs = $derived(pathCrumbs(path, rootName));
  const versioned = (url: string, mtime: number): string => `${url}&v=${String(mtime)}`;

  /** Keeps the end of a long path in view. */
  const scrollToEnd: Attachment<HTMLElement> = (node) => {
    // Reads `crumbs`, so it runs again when the path changes.
    if (crumbs.length > 0) node.scrollLeft = node.scrollWidth;
  };
</script>

<section class="viewer" {@attach onVisibility((visible) => (onScreen = visible))}>
  <header class="header" data-pan-ignore {@attach dragHandle}>
    {@render leading?.()}
    <nav class="crumbs" aria-label="Path" data-drag-ignore {@attach scrollToEnd}>
      {#each crumbs as crumb, index (crumb.path)}
        {#if index > 0}<span class="separator" aria-hidden="true">/</span>{/if}
        {#if index === crumbs.length - 1}
          <span class="crumb current" aria-current="page">{crumb.name}</span>
        {:else}
          <button
            type="button"
            class="crumb"
            onclick={() => {
              onNavigate(crumb.path);
            }}
          >
            {crumb.name}
          </button>
        {/if}
      {/each}
    </nav>
    <span class="actions" data-drag-ignore>
      <IconButton
        icon={FileSearch}
        label="Go to file"
        size="sm"
        onclick={() => {
          quickOpen = true;
        }}
      />
      {#if content?.kind === 'text' && !folder && !rendersMarkdown}
        <IconButton
          icon={Search}
          label="Search in file"
          size="sm"
          onclick={() => codeView?.openSearch()}
        />
      {/if}
      {#if content?.kind === 'text' && language === 'markdown' && !folder}
        <IconButton
          icon={markdownSource ? Eye : Code}
          label={markdownSource ? 'Show rendered' : 'Show source'}
          size="sm"
          onclick={() => {
            markdownSource = !markdownSource;
          }}
        />
      {/if}
      {#if current?.kind === 'file'}
        <IconButton
          icon={folder ? FolderOpen : FolderIcon}
          label={folder ? 'Back to the file' : 'Show the folder'}
          size="sm"
          active={folder !== null}
          onclick={() => void toggleFolder()}
        />
      {/if}
      {@render trailing?.()}
    </span>
  </header>

  <div class="body">
    {#if error !== null && !current}
      <p class="notice">{error}</p>
    {:else if !current}
      <span class="notice"><Spinner /></span>
    {:else if listing}
      <ul class="listing" data-scroll-region data-pan-ignore data-drag-ignore>
        {#if listing.path !== ''}
          <li>
            <button
              type="button"
              class="entry"
              onclick={() => {
                folder = null;
                onNavigate(parentPath(listing.path));
              }}
            >
              <Icon icon={FolderIcon} size={16} />
              <span class="name">..</span>
            </button>
          </li>
        {/if}
        {#each listing.entries as entry (entry.name)}
          <li>
            <button
              type="button"
              class="entry"
              class:selected={joinPath(listing.path, entry.name) === path}
              onclick={() => {
                open(listing.path, entry);
              }}
            >
              <Icon icon={entry.kind === 'dir' ? FolderIcon : FileIcon} size={16} />
              <span class="name">{entry.name}</span>
              {#if entry.size !== undefined}
                <span class="size">{formatBytes(entry.size)}</span>
              {/if}
            </button>
          </li>
        {:else}
          <li class="empty">Empty folder</li>
        {/each}
      </ul>
    {:else if content}
      {#if content.truncated}
        <p class="banner">
          Showing the first {formatBytes(FILE_TEXT_MAX_BYTES)} of {formatBytes(content.size)}
        </p>
      {/if}
      {#if content.kind === 'text' && rendersMarkdown}
        <div class="document" data-scroll-region data-pan-ignore data-drag-ignore>
          <Markdown source={content.text ?? ''} />
        </div>
      {:else if content.kind === 'text'}
        <div class="code">
          <CodeView
            bind:this={codeView}
            text={content.text ?? ''}
            {language}
            {line}
            {selection}
            {onSelect}
          />
        </div>
        {#if selection}
          <div class="selection-bar">
            <span>
              {selection.from === selection.to ? 'Line' : 'Lines'}
              {selectionRange(selection).replace('-', '\u2013')} selected
            </span>
            <button type="button" onclick={() => codeView?.clearSelection()}>Clear</button>
          </div>
        {/if}
      {:else if content.kind === 'image'}
        <div class="media" data-scroll-region data-pan-ignore data-drag-ignore>
          <img src={versioned(source.rawUrl(path), content.mtime)} alt={path} />
        </div>
      {:else if content.kind === 'pdf'}
        <iframe
          class="pdf"
          title={path}
          src={versioned(source.rawUrl(path), content.mtime)}
          data-pan-ignore
          data-drag-ignore
        ></iframe>
        <a class="banner" href={source.rawUrl(path)} target="_blank" rel="noopener">
          Open the PDF in a new tab
        </a>
      {:else}
        <p class="notice">Binary file, {formatBytes(content.size)}</p>
      {/if}
    {/if}
  </div>
  <QuickOpen
    open={quickOpen}
    load={() => source.all()}
    onPick={(picked: string) => {
      quickOpen = false;
      folder = null;
      onNavigate(picked);
    }}
    onClose={() => {
      quickOpen = false;
    }}
  />
</section>

<style>
  .viewer {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    background: var(--color-surface);
    color: var(--color-ink);
  }

  .header {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    height: var(--window-header-height);
    padding: 0 var(--space-1) 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
    user-select: none;
    -webkit-user-select: none;
  }

  .crumbs {
    display: flex;
    align-items: center;
    flex: 1;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
    font-size: var(--text-sm);
    white-space: nowrap;
  }

  .crumb {
    flex: none;
    padding: 2px var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font: inherit;
    cursor: pointer;
  }

  button.crumb:hover {
    background: var(--color-surface-hover);
    color: var(--color-ink);
  }

  .crumb.current {
    color: var(--color-ink);
    font-weight: var(--weight-medium);
    cursor: inherit;
  }

  .separator {
    flex: none;
    color: var(--color-ink-muted);
    opacity: 0.6;
  }

  .actions {
    display: inline-flex;
    flex: none;
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  .selection-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    flex: none;
    padding: var(--space-1) var(--space-3);
    border-top: 1px solid var(--color-border);
    background: var(--color-accent-soft);
    font-size: var(--text-sm);
  }

  .selection-bar button {
    min-height: 32px;
    padding: 0 var(--space-3);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: inherit;
    font: inherit;
  }

  .code,
  .listing,
  .document,
  .media,
  .pdf {
    flex: 1;
    min-height: 0;
  }

  .listing,
  .document,
  .media {
    overflow: auto;
    overscroll-behavior: contain;
    touch-action: pan-x pan-y;
  }

  .listing {
    margin: 0;
    padding: var(--space-1) 0;
    list-style: none;
  }

  .entry {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    padding: var(--space-1) var(--space-3);
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .entry:hover {
    background: var(--color-surface-hover);
  }

  .entry.selected {
    background: var(--color-accent-soft);
  }

  .entry :global(svg) {
    flex: none;
    color: var(--color-ink-muted);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .size,
  .empty {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .empty {
    padding: var(--space-2) var(--space-3);
  }

  .document {
    padding: var(--space-4) 20px;
    font-size: var(--text-md);
  }

  .media {
    display: grid;
    place-items: center;
    padding: var(--space-2);
  }

  .media img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }

  .pdf {
    width: 100%;
    border: 0;
  }

  .banner {
    flex: none;
    margin: 0;
    padding: var(--space-1) var(--space-3);
    background: var(--color-surface-hover);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .notice {
    display: grid;
    flex: 1;
    place-items: center;
    margin: 0;
    padding: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    text-align: center;
  }
</style>
