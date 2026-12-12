<script lang="ts">
  import {
    FILE_TEXT_MAX_BYTES,
    selectionRange,
    type FileLanguage,
    type FileSelection,
  } from '@modelboard/shared';
  import { formatBytes } from '../../lib/core/files.ts';
  import type { CodeMeasure } from '../../lib/core/fitWidth.ts';
  import CodeView from '../atoms/CodeView.svelte';
  import Markdown from '../atoms/Markdown.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import type { FileShown } from '../types.ts';

  interface Props {
    /** Relative to the workspace folder. */
    path: string;
    /** What the path is; null until read. */
    shown: FileShown | null;
    /** Why the last read failed. */
    error: string | null;
    /** Where an image's or PDF's bytes load from. */
    rawUrl: string;
    /** Text shows as rendered Markdown instead of code. */
    rendersMarkdown: boolean;
    language: FileLanguage | null;
    /** 1-based line to highlight. */
    line: number | null;
    /** Lines picked for an agent. */
    selection: FileSelection | null;
    onSelect: (selection: FileSelection | null) => void;
    /** Text to mark in the code, as typed. */
    query: string;
    caseSensitive: boolean;
    /** The code editor has loaded. */
    onReady: () => void;
  }

  let {
    path,
    shown,
    error,
    rawUrl,
    rendersMarkdown,
    language,
    line,
    selection,
    onSelect,
    query,
    caseSensitive,
    onReady,
  }: Props = $props();

  let codeView = $state<{
    clearSelection: () => void;
    revealLine: (line: number) => void;
    measure: () => CodeMeasure | null;
  }>();

  const content = $derived(shown?.kind === 'file' ? shown.content : null);
  const versioned = (url: string, mtime: number): string => `${url}&v=${String(mtime)}`;

  /** What the code editor reports about itself; null while no code shows or it is not laid out. */
  export function measure(): CodeMeasure | null {
    return codeView?.measure() ?? null;
  }

  export function revealLine(target: number): void {
    codeView?.revealLine(target);
  }
</script>

{#if error !== null && !shown}
  <p class="notice">{error}</p>
{:else if !shown}
  <span class="notice"><Spinner /></span>
{:else if shown.kind === 'dir'}
  <p class="notice">Pick a file</p>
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
        {query}
        {caseSensitive}
        {onReady}
      />
    </div>
    {#if selection}
      <div class="selection-bar">
        <span>
          {selection.from === selection.to ? 'Line' : 'Lines'}
          {selectionRange(selection).replace('-', '–')} selected
        </span>
        <button type="button" onclick={() => codeView?.clearSelection()}>Clear</button>
      </div>
    {/if}
  {:else if content.kind === 'image'}
    <div class="media" data-scroll-region data-pan-ignore data-drag-ignore>
      <img src={versioned(rawUrl, content.mtime)} alt={path} />
    </div>
  {:else if content.kind === 'pdf'}
    <iframe
      class="pdf"
      title={path}
      src={versioned(rawUrl, content.mtime)}
      data-pan-ignore
      data-drag-ignore
    ></iframe>
    <a class="banner" href={rawUrl} target="_blank" rel="noopener"> Open the PDF in a new tab </a>
  {:else}
    <p class="notice">Binary file, {formatBytes(content.size)}</p>
  {/if}
{/if}

<style>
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
  .document,
  .media,
  .pdf {
    flex: 1;
    min-height: 0;
  }

  .document,
  .media {
    overflow: auto;
    overscroll-behavior: contain;
    touch-action: pan-x pan-y;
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

  /* At board size, whatever scale the window lays out its UI at: it grows as the board zooms. */
  .media img {
    zoom: calc(1 / var(--ui-scale, 1));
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
