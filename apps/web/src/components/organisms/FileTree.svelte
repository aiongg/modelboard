<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import FileIcon from '@lucide/svelte/icons/file';
  import FolderIcon from '@lucide/svelte/icons/folder';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import type { FileEntry } from '@modelboard/shared';
  import { tick, untrack } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import { CHANGE_NAMES, NO_MARKS, type ChangeMarks } from '../../lib/core/changeMarks.ts';
  import { ancestorFolders, treeRows } from '../../lib/core/fileTree.ts';
  import Icon from '../atoms/Icon.svelte';
  import Spinner from '../atoms/Spinner.svelte';

  interface Props {
    /** A folder's entries: folders first, then files. */
    list: (path: string) => Promise<FileEntry[]>;
    /** The path open in the window; shown expanded to and marked. */
    current: string;
    /** Whether `current` is a folder, which is then expanded too. */
    currentIsFolder: boolean;
    onOpenFile: (path: string) => void;
    /** Git changes to mark: a status letter on files, a dot on folders holding changes. */
    marks?: ChangeMarks;
  }

  let { list, current, currentIsFolder, onOpenFile, marks = NO_MARKS }: Props = $props();

  const listings = new SvelteMap<string, FileEntry[]>();
  const failed = new SvelteMap<string, string>();
  const expanded = new SvelteSet<string>();
  /** A folder the user asked to see from the path crumbs; marked until the next one. */
  let revealed = $state<string | null>(null);
  let scroller = $state<HTMLElement>();

  const rows = $derived(treeRows(listings, expanded));

  async function load(folder: string): Promise<void> {
    try {
      const entries = await list(folder);
      listings.set(folder, entries);
      failed.delete(folder);
    } catch (err) {
      failed.set(folder, err instanceof Error ? err.message : String(err));
      if (!listings.has(folder)) listings.set(folder, []);
    }
  }

  /** Expands the folders down to `path` (and `path` itself if `open`), loading what's missing. */
  async function expandTo(path: string, open: boolean): Promise<void> {
    const folders = ancestorFolders(path);
    if (open && path !== '') folders.push(path);
    for (const folder of folders) if (folder !== '') expanded.add(folder);
    await Promise.all(folders.filter((f) => !listings.has(f)).map(load));
    await tick();
    scrollTo(path);
  }

  /** Scrolls the tree, not the page or the board, so `path`'s row is in view. */
  function scrollTo(path: string): void {
    const row = scroller?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);
    if (!scroller || !row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (bottom > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = bottom - scroller.clientHeight;
    }
  }

  // Follows the open file.
  $effect(() => {
    const path = current;
    const open = currentIsFolder;
    untrack(() => void expandTo(path, open));
  });

  /** Opens the folders down to `path` and marks it. */
  export function reveal(path: string): void {
    revealed = path;
    void expandTo(path, true);
  }

  function toggle(path: string): void {
    if (expanded.has(path)) {
      expanded.delete(path);
      return;
    }
    expanded.add(path);
    // Shows what it last listed while it lists again.
    void load(path);
  }
</script>

<div class="tree" bind:this={scroller} data-scroll-region data-pan-ignore data-drag-ignore>
  {#if !listings.has('')}
    <span class="notice"><Spinner /></span>
  {/if}
  {#if failed.has('')}
    <p class="notice">{failed.get('')}</p>
  {/if}
  <ul role="tree" aria-label="Files">
    {#each rows as row (row.path)}
      <li role="none">
        <button
          type="button"
          role="treeitem"
          class="row"
          class:current={row.path === current}
          class:revealed={row.path === revealed}
          aria-expanded={row.kind === 'dir' ? row.expanded : undefined}
          aria-selected={row.path === current}
          data-path={row.path}
          style:--depth={row.depth}
          onclick={() => {
            if (row.kind === 'dir') toggle(row.path);
            else onOpenFile(row.path);
          }}
        >
          {#if row.kind === 'dir'}
            <span class="chevron" class:open={row.expanded}>
              <Icon icon={ChevronRight} size={14} />
            </span>
            <Icon icon={row.expanded ? FolderOpen : FolderIcon} size={16} />
          {:else}
            <span class="chevron"></span>
            <Icon icon={FileIcon} size={16} />
          {/if}
          <span class="name">{row.name}</span>
          {#if row.loading}<Spinner size={12} />{/if}
          {#if row.kind === 'dir'}
            {#if marks.folders.has(row.path)}
              <span class="dot" title="Contains changes" role="img" aria-label="Contains changes"
              ></span>
            {/if}
          {:else}
            {@const letter = marks.files.get(row.path)}
            {#if letter}
              <span
                class="letter letter-{letter === '?' ? 'U' : letter}"
                title={CHANGE_NAMES[letter]}
                role="img"
                aria-label={CHANGE_NAMES[letter]}
              >
                {letter}
              </span>
            {/if}
          {/if}
        </button>
        {#if row.expanded && failed.has(row.path)}
          <p class="failed" style:--depth={row.depth + 1}>{failed.get(row.path)}</p>
        {:else if row.expanded && listings.get(row.path)?.length === 0}
          <p class="failed" style:--depth={row.depth + 1}>Empty folder</p>
        {/if}
      </li>
    {/each}
  </ul>
</div>

<style>
  .tree {
    flex: 1;
    min-height: 0;
    padding: var(--space-1) 0;
    overflow: auto;
    overscroll-behavior: contain;
    touch-action: pan-x pan-y;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    width: 100%;
    min-height: max(28px, var(--touch-min, 0px));
    padding: 0 var(--space-2) 0 calc(var(--space-1) + var(--depth) * 14px);
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }

  .row:hover {
    background: var(--color-surface-hover);
  }

  .row.current,
  .row.revealed {
    background: var(--color-accent-soft);
  }

  .row.current {
    font-weight: var(--weight-medium);
  }

  .row :global(svg) {
    flex: none;
    color: var(--color-ink-muted);
  }

  .chevron {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 14px;
    transition: transform var(--duration-fast) var(--ease-out);
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .letter {
    flex: none;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .letter-A,
  .letter-U {
    color: var(--color-change-added);
  }

  .letter-M {
    color: var(--color-change-modified);
  }

  .letter-R {
    color: var(--color-change-renamed);
  }

  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--color-change-modified);
  }

  .failed,
  .notice {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .failed {
    padding: var(--space-1) var(--space-2) var(--space-1)
      calc(var(--space-1) + var(--depth) * 14px + 20px);
  }

  .notice {
    display: grid;
    place-items: center;
    padding: var(--space-3);
  }
</style>
