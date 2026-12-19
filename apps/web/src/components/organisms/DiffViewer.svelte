<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import { diffLabel, type DiffData, type DiffFile } from '@modelboard/shared';
  import { untrack, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { onVisibility } from '../../lib/actions/visible.ts';
  import { diffPane } from '../../lib/core/fileViewer.ts';
  import { quoteText, type Quote } from '../../lib/core/quotes.ts';
  import type { DiffSelection } from '../atoms/diffMirror.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import DiffFileBody from '../molecules/DiffFileBody.svelte';
  import DiffFileList from '../molecules/DiffFileList.svelte';
  import LinesBar from '../molecules/LinesBar.svelte';
  import type { DiffWindowView } from '../types.ts';

  interface Props {
    /** What the window shows for `data`. */
    view: DiffWindowView;
    data: DiffData;
    /** Reads the changed files, the open file and the branches of `data` (again). */
    onLoad: (data: DiffData) => void;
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
    /** Quotes selected lines into the task's chat; absent: no Quote button. */
    onQuote?: ((quote: Quote) => void) | undefined;
  }

  let { view, data, onLoad, onChange, onOpenFile, leading, trailing, dragHandle, onQuote }: Props =
    $props();

  /** The lines selected in the shown file's diff. */
  let pickedIn = $state<{ path: string | null; lines: DiffSelection | null }>({
    path: null,
    lines: null,
  });
  // A selection belongs to the file it was made in.
  const picked = $derived(pickedIn.path === data.path ? pickedIn.lines : null);
  const span = $derived(
    picked === null
      ? ''
      : picked.from === picked.to
        ? String(picked.from)
        : `${String(picked.from)}–${String(picked.to)}`,
  );

  let wasHidden = false;

  const list = $derived(view.list.data);
  const detail = $derived(view.detail?.data ?? null);
  const loading = $derived(view.list.loading || view.detail?.loading === true);
  const networkError = $derived(view.list.error ?? view.detail?.error ?? null);

  // Reads on mount and when the comparison or the shown file changes; what was read of them
  // before shows meanwhile.
  $effect(() => {
    const shown: DiffData = { base: data.base, head: data.head, path: data.path };
    untrack(() => {
      onLoad(shown);
    });
  });

  const reload = () => {
    onLoad(data);
  };

  // Hidden windows stay as they were; coming back on screen reads the repository again.
  function visibility(visible: boolean): void {
    if (!visible) wasHidden = true;
    else if (wasHidden) {
      wasHidden = false;
      reload();
    }
  }

  const label = $derived(diffLabel(data, list?.ok ? (list.base ?? undefined) : undefined));
  const failure = $derived(list?.ok === false ? list.message : networkError);
  const files = $derived(list?.ok ? list.files : []);
  const openable = $derived(list?.ok === true && list.openable);
  const shownFile = $derived(
    data.path === null ? null : (files.find((f) => f.path === data.path) ?? null),
  );
  const branches = $derived(view.branches);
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
</script>

<section class="viewer" {@attach onVisibility(visibility)}>
  <header class="header" data-pan-ignore {@attach dragHandle}>
    {@render leading?.()}
    <span class="label">{label}</span>
    <span class="actions" data-drag-ignore>
      <span class:spinning={loading}>
        <IconButton icon={RefreshCw} label="Refresh" size="sm" onclick={reload} />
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
      {#if detail !== null || failure === null}
        <DiffFileBody
          view={diffPane(detail, null)}
          onSelect={(next: DiffSelection | null) => {
            pickedIn = { path: data.path, lines: next };
          }}
        />
      {/if}
    </div>
    {#if picked && onQuote}
      {@const target = picked}
      {@const path = data.path}
      <LinesBar
        label="{target.from === target.to ? 'Line' : 'Lines'} {span} ({target.side} side) selected"
        quoteLabel="Quote {target.from === target.to ? 'line' : 'lines'} {span}"
        onQuote={() => {
          onQuote({
            source: { kind: 'diff', path, side: target.side, from: target.from, to: target.to },
            text: quoteText(target.text),
          });
          window.getSelection()?.removeAllRanges();
          pickedIn = { path: data.path, lines: null };
        }}
      />
    {/if}
  {:else}
    <div class="body list" data-scroll-region data-pan-ignore data-drag-ignore>
      {#if list === null && failure === null}
        <span class="notice"><Spinner /></span>
      {:else if list?.ok}
        {#if files.length === 0}
          <p class="notice">No changes</p>
        {:else}
          <DiffFileList
            {files}
            onOpen={(path: string) => {
              onChange({ path });
            }}
          />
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

  .counts {
    flex: none;
    color: var(--color-ink-muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }
</style>
