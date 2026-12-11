<script lang="ts">
  import CaseSensitive from '@lucide/svelte/icons/case-sensitive';
  import Search from '@lucide/svelte/icons/search';
  import type { AllFilesResponse, SearchFilesResponse } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import { untrack } from 'svelte';
  import { NO_MARKS, type ChangeMarks } from '../../lib/core/changeMarks.ts';
  import { highlightRuns, rankPaths, type FuzzyMatch } from '../../lib/core/fuzzy.ts';
  import { findLineMatches, rangeRuns, type LineMatch } from '../../lib/core/textSearch.ts';
  import Icon from '../atoms/Icon.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import type { FileSource } from '../types.ts';
  import FileTree from './FileTree.svelte';

  interface Props {
    source: FileSource;
    /** The path open in the window. */
    path: string;
    /** Whether `path` is a folder. */
    isFolder: boolean;
    /** The open text file's text, for "In this file"; null for anything else. */
    text: string | null;
    /** The search box's text; the code pane marks it. */
    query: string;
    caseSensitive: boolean;
    /** Opens a file of the workspace, at a line or not. */
    onOpen: (path: string, line: number | null) => void;
    /** Goes to a line of the open file. */
    onLine: (line: number) => void;
    /** Sections between the search box and the tree. */
    sections?: Snippet;
    /** Git changes the tree marks. */
    marks?: ChangeMarks;
  }

  let {
    source,
    path,
    isFolder,
    text,
    query = $bindable(),
    caseSensitive = $bindable(),
    onOpen,
    onLine,
    sections,
    marks = NO_MARKS,
  }: Props = $props();

  const IN_FILE_MAX = 100;
  const FILES_MAX = 20;
  const TEXT_DELAY_MS = 250;
  const ALL_FILES_FRESH_MS = 10_000;

  type Result =
    | ({ kind: 'line' } & LineMatch)
    | ({ kind: 'file' } & FuzzyMatch)
    | ({ kind: 'text' } & SearchFilesResponse['matches'][number]);

  let input = $state<HTMLInputElement>();
  let list = $state<HTMLElement>();
  let tree = $state<{ reveal: (path: string) => void }>();
  let allFiles = $state<{ at: number; files: AllFilesResponse } | null>(null);
  let textFound = $state<SearchFilesResponse | null>(null);
  let textError = $state<string | null>(null);
  let selected = $state(0);
  /** The section the keyboard starts in: Mod+F the open file, Mod+P file names. */
  let prefer = $state<'line' | 'file'>('line');

  const searching = $derived(query !== '');
  const inFile = $derived<Result[]>(
    searching && text !== null
      ? findLineMatches(text, query, caseSensitive, IN_FILE_MAX).map((m) => ({
          kind: 'line',
          ...m,
        }))
      : [],
  );
  const files = $derived<Result[]>(
    searching && allFiles
      ? rankPaths(query, allFiles.files.paths, FILES_MAX).map((m) => ({ kind: 'file', ...m }))
      : [],
  );
  const textHits = $derived<Result[]>(
    (textFound?.matches ?? []).map((m) => ({ kind: 'text', ...m })),
  );
  const results = $derived([...inFile, ...files, ...textHits]);

  const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

  // File names: the workspace's list, fetched again once it is a few seconds old.
  $effect(() => {
    if (!searching) return;
    untrack(() => {
      if (allFiles && Date.now() - allFiles.at < ALL_FILES_FRESH_MS) return;
      source.all().then(
        (loaded) => (allFiles = { at: Date.now(), files: loaded }),
        () => undefined,
      );
    });
  });

  // Workspace text: asked after a pause in typing; a newer query cancels the older one.
  $effect(() => {
    const q = query;
    const exact = caseSensitive;
    textFound = null;
    textError = null;
    if (q === '') return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      source.search(q, exact, abort.signal).then(
        (found) => {
          if (!abort.signal.aborted) textFound = found;
        },
        (err: unknown) => {
          if (!abort.signal.aborted) textError = message(err);
        },
      );
    }, TEXT_DELAY_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  });

  /** A new query starts at the preferred section's first result. */
  function restart(): void {
    selected = prefer === 'file' && files.length > 0 ? inFile.length : 0;
  }

  $effect(() => {
    const row = list?.querySelectorAll<HTMLElement>('[role="option"]')[selected];
    if (!list || !row) return;
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
    }
  });

  function choose(result: Result): void {
    if (result.kind === 'line') onLine(result.line);
    else if (result.kind === 'file') onOpen(result.path, null);
    else onOpen(result.path, result.line);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (results.length > 0) selected = (selected + step + results.length) % results.length;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const result = results[selected];
      if (result) choose(result);
    } else if (event.key === 'Escape' && query !== '') {
      event.preventDefault();
      event.stopPropagation();
      query = '';
    }
  }

  /** Focuses the search box, selecting its text; the keyboard starts in `section`'s results. */
  export function focusSearch(section: 'line' | 'file'): void {
    prefer = section;
    input?.focus();
    input?.select();
    selected = section === 'file' && files.length > 0 ? inFile.length : 0;
  }

  /** Clears the search and shows `folder` in the tree. */
  export function reveal(folder: string): void {
    query = '';
    queueMicrotask(() => tree?.reveal(folder));
  }
</script>

{#snippet hitText(text: string, ranges: [number, number][])}
  {#each rangeRuns(text, ranges) as run, i (i)}
    {#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}
  {/each}
{/snippet}

{#snippet resultRow(result: Result, index: number)}
  <li role="option" aria-selected={index === selected}>
    <button
      type="button"
      class="result"
      class:selected={index === selected}
      class:line={result.kind === 'line'}
      tabindex="-1"
      onclick={() => {
        selected = index;
        choose(result);
      }}
    >
      {#if result.kind === 'line'}
        <span class="where">{result.line}</span>
        <span class="text">{@render hitText(result.text, result.ranges)}</span>
      {:else if result.kind === 'file'}
        <span class="text path">
          {#each highlightRuns(result.path, result.indices) as run, i (i)}
            {#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}
          {/each}
        </span>
      {:else}
        <span class="where path">{result.path}:{result.line}</span>
        <span class="text">{@render hitText(result.text, result.ranges)}</span>
      {/if}
    </button>
  </li>
{/snippet}

<div class="sidebar" data-pan-ignore data-drag-ignore>
  <div class="search">
    <Icon icon={Search} size={14} />
    <input
      bind:this={input}
      bind:value={query}
      type="search"
      placeholder="Search files and text"
      aria-label="Search files and text"
      autocomplete="off"
      autocapitalize="off"
      spellcheck={false}
      role="combobox"
      aria-expanded={searching}
      aria-controls="file-search-results"
      oninput={restart}
      onkeydown={onKeydown}
    />
    <button
      type="button"
      class="case"
      class:on={caseSensitive}
      aria-label="Match case"
      aria-pressed={caseSensitive}
      title="Match case"
      onclick={() => {
        caseSensitive = !caseSensitive;
        restart();
      }}
    >
      <Icon icon={CaseSensitive} size={16} />
    </button>
  </div>

  {#if searching}
    <ul
      class="results"
      id="file-search-results"
      role="listbox"
      aria-label="Search results"
      bind:this={list}
      data-scroll-region
    >
      {#if text !== null}
        <li class="heading" role="presentation">In this file</li>
        {#each inFile as result, i (i)}
          {@render resultRow(result, i)}
        {:else}
          <li class="empty" role="presentation">No matches</li>
        {/each}
      {/if}
      <li class="heading" role="presentation">Files</li>
      {#each files as result, i (i)}
        {@render resultRow(result, inFile.length + i)}
      {:else}
        <li class="empty" role="presentation">
          {#if allFiles}No matching files{:else}<Spinner size={12} />{/if}
        </li>
      {/each}
      <li class="heading" role="presentation">Text</li>
      {#if textError !== null}
        <li class="empty" role="presentation">{textError}</li>
      {:else if !textFound}
        <li class="empty" role="presentation"><Spinner size={12} /></li>
      {:else}
        {#each textHits as result, i (i)}
          {@render resultRow(result, inFile.length + files.length + i)}
        {:else}
          <li class="empty" role="presentation">No matches</li>
        {/each}
        {#if textFound.truncated}
          <li class="empty" role="presentation">Showing the first {textHits.length} matches</li>
        {/if}
      {/if}
    </ul>
  {:else}
    {@render sections?.()}
  {/if}
  <div class="tree" class:hidden={searching}>
    <FileTree
      bind:this={tree}
      list={(folder: string) => source.list(folder)}
      current={path}
      currentIsFolder={isFolder}
      {marks}
      onOpenFile={(file: string) => {
        onOpen(file, null);
      }}
    />
  </div>
</div>

<style>
  .sidebar {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    background: var(--color-surface);
  }

  .search {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    margin: var(--space-2);
    padding: 0 var(--space-1) 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink-muted);
  }

  .search:focus-within {
    border-color: var(--color-accent);
  }

  input {
    flex: 1;
    min-width: 0;
    height: max(30px, calc(var(--touch-min, 0px) - 8px));
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
  }

  input::-webkit-search-cancel-button {
    cursor: pointer;
  }

  .case {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  .case.on {
    background: var(--color-accent-soft);
    color: var(--color-accent);
  }

  .tree {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  .tree.hidden {
    display: none;
  }

  .results {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 0 0 var(--space-2);
    overflow: auto;
    overscroll-behavior: contain;
    touch-action: pan-x pan-y;
    list-style: none;
  }

  .heading {
    position: sticky;
    top: 0;
    padding: var(--space-1) var(--space-2);
    background: var(--color-surface);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .empty {
    padding: var(--space-1) var(--space-3);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .result {
    display: flex;
    flex-direction: column;
    gap: 1px;
    width: 100%;
    min-height: max(28px, var(--touch-min, 0px));
    padding: var(--space-1) var(--space-3);
    border: 0;
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .result.line {
    flex-direction: row;
    align-items: baseline;
    gap: var(--space-2);
  }

  .result.line .where {
    flex: none;
    min-width: 3ch;
    font-family: var(--font-mono);
    text-align: right;
  }

  .result:hover,
  .result.selected {
    background: var(--color-surface-hover);
  }

  .result.selected {
    box-shadow: inset 2px 0 0 var(--color-accent);
  }

  .where {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .text,
  .where {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: pre;
  }

  .text {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }

  .path {
    font-family: var(--font-mono);
    white-space: nowrap;
  }

  mark {
    border-radius: 2px;
    background: var(--color-warning-soft);
    color: inherit;
    font-weight: var(--weight-medium);
  }
</style>
