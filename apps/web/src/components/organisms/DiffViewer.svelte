<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import {
    diffLabel,
    type DiffData,
    type DiffFile,
    type DiffFileResponse,
    type DiffFilesResponse,
    type GitBranch as Branch,
  } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { onVisibility } from '../../lib/actions/visible.ts';
  import DiffCodeView from '../atoms/DiffCodeView.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import type { DiffRange } from '../../lib/ports/diffGateway.ts';
  import type { DiffSource } from '../types.ts';

  interface Props {
    source: DiffSource;
    data: DiffData;
    /** What the window compares or shows changed (a branch picked, a file opened or left). */
    onChange: (change: Partial<DiffData>) => void;
    /** Opens a file window on `path`. */
    onOpenFile: (path: string) => void;
    /** Before the title: a window's grip, a back button. */
    leading?: Snippet;
    /** After the actions: a close button. */
    trailing?: Snippet;
    /** Dragging the header moves the window around the viewer. */
    dragHandle?: Attachment<HTMLElement>;
  }

  let { source, data, onChange, onOpenFile, leading, trailing, dragHandle }: Props = $props();

  let list = $state<DiffFilesResponse | null>(null);
  let detail = $state<DiffFileResponse | null>(null);
  let branches = $state<Branch[]>([]);
  let loading = $state(false);
  let networkError = $state<string | null>(null);
  let wasHidden = false;
  let request = 0;

  const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

  /** Reads the file list (and the open file) again; the old answer stays until the new one is here. */
  async function load(range: DiffRange, path: string | null): Promise<void> {
    const ticket = ++request;
    loading = true;
    try {
      const [files, one, branchList] = await Promise.all([
        source.files(range),
        path === null ? Promise.resolve(null) : source.file(range, path),
        source.branches(),
      ]);
      if (ticket !== request) return;
      list = files;
      detail = one;
      if (branchList.ok) branches = branchList.branches;
      networkError = null;
    } catch (err) {
      if (ticket === request) networkError = message(err);
    } finally {
      if (ticket === request) loading = false;
    }
  }

  // Loads on mount and when the comparison or the shown file changes.
  $effect(() => {
    void load({ base: data.base, head: data.head }, data.path);
  });

  const reload = () => load({ base: data.base, head: data.head }, data.path);

  // Hidden windows stay as they were; coming back on screen reads the repository again.
  function visibility(visible: boolean): void {
    if (!visible) wasHidden = true;
    else if (wasHidden) {
      wasHidden = false;
      void reload();
    }
  }

  const label = $derived(diffLabel(data, list?.ok ? (list.base ?? undefined) : undefined));
  const failure = $derived(list?.ok === false ? list.message : networkError);
  const files = $derived(list?.ok ? list.files : []);
  const openable = $derived(list?.ok === true && list.openable);
  const shownFile = $derived(
    data.path === null ? null : (files.find((f) => f.path === data.path) ?? null),
  );
  const branchNames = $derived(
    data.head === null || branches.some((b) => b.name === data.head)
      ? branches.map((b) => b.name)
      : [data.head, ...branches.map((b) => b.name)],
  );

  function pick(event: Event): void {
    const value = (event.currentTarget as HTMLSelectElement).value;
    onChange({ base: null, head: value === '' ? null : value, path: null });
  }

  const counts = (file: DiffFile): string =>
    file.binary ? 'binary' : `+${String(file.additions ?? '?')} −${String(file.deletions ?? '?')}`;

  const STATUS_NAMES = { A: 'Added', M: 'Modified', D: 'Deleted', R: 'Renamed' } as const;
</script>

<section class="viewer" {@attach onVisibility(visibility)}>
  <header class="header" data-pan-ignore {@attach dragHandle}>
    {@render leading?.()}
    <span class="label">{label}</span>
    <span class="actions" data-drag-ignore>
      <span class:spinning={loading}>
        <IconButton icon={RefreshCw} label="Refresh" size="sm" onclick={() => void reload()} />
      </span>
      {@render trailing?.()}
    </span>
  </header>

  <div class="toolbar" data-pan-ignore data-drag-ignore>
    <Icon icon={GitBranch} size={14} />
    <select class="picker" aria-label="Compare" value={data.head ?? ''} onchange={pick}>
      <option value="">Working tree</option>
      {#each branchNames as name (name)}
        <option value={name}>{name}</option>
      {/each}
    </select>
  </div>

  {#if failure !== null}
    <p class="notice" role="alert">{failure}</p>
  {/if}

  {#if data.path !== null}
    <div class="file-bar" data-pan-ignore data-drag-ignore>
      <IconButton
        icon={ArrowLeft}
        label="Back to the changed files"
        size="sm"
        onclick={() => {
          onChange({ path: null });
        }}
      />
      <span class="file-path">{data.path}</span>
      {#if shownFile}<span class="counts">{counts(shownFile)}</span>{/if}
      {#if openable && shownFile?.status !== 'D'}
        <button
          type="button"
          class="open-file"
          onclick={() => {
            if (data.path !== null) onOpenFile(data.path);
          }}
        >
          Open file <Icon icon={ExternalLink} size={12} />
        </button>
      {/if}
    </div>
    <div class="body">
      {#if detail?.ok === true}
        {#if detail.original.binary || detail.modified.binary}
          <p class="notice">Binary file, no text diff</p>
        {:else if detail.original.tooLarge || detail.modified.tooLarge}
          <p class="notice">This file is too large to show its diff</p>
        {:else}
          <DiffCodeView
            original={detail.original.text ?? ''}
            modified={detail.modified.text ?? ''}
            language={detail.language}
          />
        {/if}
      {:else if detail?.ok === false}
        <p class="notice">{detail.message}</p>
      {:else if failure === null}
        <span class="notice"><Spinner /></span>
      {/if}
    </div>
  {:else}
    <div class="body list" data-scroll-region data-pan-ignore data-drag-ignore>
      {#if list === null && failure === null}
        <span class="notice"><Spinner /></span>
      {:else if list?.ok}
        {#if files.length === 0}
          <p class="notice">No changes</p>
        {:else}
          <ul class="files">
            {#each files as file (file.path)}
              <li>
                <button
                  type="button"
                  class="row"
                  onclick={() => {
                    onChange({ path: file.path });
                  }}
                >
                  <span class="status status-{file.status}" title={STATUS_NAMES[file.status]}>
                    {file.status}
                  </span>
                  <span class="name">
                    {file.oldPath === null ? file.path : `${file.oldPath} → ${file.path}`}
                  </span>
                  <span class="counts">{counts(file)}</span>
                </button>
              </li>
            {/each}
          </ul>
          {#if list.truncated}
            <p class="notice">Only the first {files.length} files are listed</p>
          {/if}
        {/if}
      {/if}
    </div>
  {/if}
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

  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    padding: 0 var(--space-1);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .actions {
    display: inline-flex;
    flex: none;
  }

  .spinning :global(svg) {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .toolbar,
  .file-bar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex: none;
    padding: var(--space-1) var(--space-3);
    border-bottom: 1px solid var(--color-border);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .file-bar {
    padding-left: var(--space-1);
  }

  .picker {
    flex: 1;
    min-width: 0;
    padding: 2px var(--space-1);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
  }

  .file-path {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--color-ink);
    direction: rtl;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .open-file {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    padding: 2px var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font: inherit;
    cursor: pointer;
  }

  .body {
    flex: 1;
    min-height: 0;
  }

  .list {
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .notice {
    display: grid;
    place-items: center;
    margin: 0;
    padding: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    text-align: center;
  }

  .files {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    padding: var(--space-2) var(--space-3);
    border: 0;
    border-bottom: 1px solid var(--color-border);
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .row:hover {
    background: var(--color-surface-hover);
  }

  .status {
    flex: none;
    width: 1.5em;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    text-align: center;
  }

  .status-A {
    color: var(--color-change-added);
  }

  .status-M {
    color: var(--color-change-modified);
  }

  .status-D {
    color: var(--color-change-deleted);
  }

  .status-R {
    color: var(--color-change-renamed);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    direction: rtl;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .counts {
    flex: none;
    color: var(--color-ink-muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }
</style>
