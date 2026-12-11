<script lang="ts">
  import type { AllFilesResponse } from '@modelboard/shared';
  import { highlightRuns, rankPaths } from '../../lib/core/fuzzy.ts';
  import Dialog from '../atoms/Dialog.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import TextInput from '../atoms/TextInput.svelte';

  interface Props {
    open: boolean;
    /** Every file path of the workspace; called each time the dialog opens. */
    load: () => Promise<AllFilesResponse>;
    onPick: (path: string) => void;
    onClose: () => void;
  }

  let { open, load, onPick, onClose }: Props = $props();

  const LIMIT = 50;

  let query = $state('');
  let files = $state<AllFilesResponse | null>(null);
  let error = $state<string | null>(null);
  let selected = $state(0);
  let input = $state<HTMLInputElement>();
  let list = $state<HTMLElement>();

  const results = $derived(rankPaths(query, files?.paths ?? [], LIMIT));

  $effect(() => {
    if (!open) return;
    query = '';
    selected = 0;
    files = null;
    error = null;
    let current = true;
    load().then(
      (loaded) => {
        if (current) files = loaded;
      },
      (err: unknown) => {
        if (current) error = err instanceof Error ? err.message : String(err);
      },
    );
    return () => {
      current = false;
    };
  });

  $effect(() => {
    if (open) input?.focus();
  });

  $effect(() => {
    list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  });

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (results.length > 0) selected = (selected + step + results.length) % results.length;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const match = results[selected];
      if (match) onPick(match.path);
    }
  }
</script>

<Dialog {open} {onClose} label="Go to file">
  <div class="quick" data-pan-ignore data-drag-ignore>
    <TextInput
      bind:value={query}
      bind:element={input}
      placeholder="Go to file"
      aria-label="File name"
      autocomplete="off"
      autocapitalize="off"
      spellcheck={false}
      role="combobox"
      aria-expanded="true"
      aria-controls="quick-open-list"
      oninput={() => {
        selected = 0;
      }}
      onkeydown={onKeydown}
    />
    {#if error !== null}
      <p class="notice">{error}</p>
    {:else if !files}
      <span class="notice"><Spinner /></span>
    {:else}
      {#if files.truncated}
        <p class="banner">The workspace has more files than this list holds.</p>
      {/if}
      <ul class="results" id="quick-open-list" role="listbox" bind:this={list}>
        {#each results as match, index (match.path)}
          <li role="option" aria-selected={index === selected}>
            <button
              type="button"
              class="result"
              class:selected={index === selected}
              tabindex="-1"
              onclick={() => {
                onPick(match.path);
              }}
            >
              {#each highlightRuns(match.path, match.indices) as run, runIndex (runIndex)}
                {#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}
              {/each}
            </button>
          </li>
        {:else}
          <li class="notice">No matching files</li>
        {/each}
      </ul>
    {/if}
  </div>
</Dialog>

<style>
  .quick {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    flex: 1;
    min-height: 0;
    padding: var(--space-3);
  }

  .results {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }

  .result {
    display: block;
    width: 100%;
    padding: var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  .result:hover,
  .result.selected {
    background: var(--color-surface-hover);
  }

  mark {
    background: none;
    color: var(--color-accent);
    font-weight: var(--weight-medium);
  }

  .notice,
  .banner {
    padding: var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    list-style: none;
  }

  .banner {
    margin: 0;
    padding: 0;
  }
</style>
