<script lang="ts">
  import { isOverlayOpen } from '../../lib/actions/keyboard.ts';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
  import type { HistorySearchMode } from '@modelboard/shared';
  import { historyFilterCount, type HistorySearchInput } from '../../lib/core/history.ts';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Select from '../atoms/Select.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import HistoryResultCard from '../molecules/HistoryResultCard.svelte';
  import type { HistoryConversationView, HistoryGroupView, SelectOption } from '../types.ts';

  interface Props {
    input: HistorySearchInput;
    onInput: (patch: Partial<HistorySearchInput>) => void;
    /** Project keys with names, and account names, the filters offer. */
    projects: readonly SelectOption[];
    accounts: readonly SelectOption[];
    results: readonly HistoryGroupView[];
    /** Some machine has not answered yet. */
    searching: boolean;
    /** What the machines said: fallbacks, and why one could not search. */
    notes: readonly { readonly key: string; readonly text: string; readonly failed: boolean }[];
    /** With no query: the most recent conversations. */
    recent: readonly HistoryConversationView[];
    recentLoading: boolean;
    /** Opens a conversation (its key) at a hit (its key), or at its start (null). */
    onOpen: (key: string, hit: string | null) => void;
    onSimilar: (key: string, hit: string) => void;
    onRefresh: () => void;
    onClose: () => void;
  }

  let {
    input,
    onInput,
    projects,
    accounts,
    results,
    searching,
    notes,
    recent,
    recentLoading,
    onOpen,
    onSimilar,
    onRefresh,
    onClose,
  }: Props = $props();

  const MODES: readonly { mode: HistorySearchMode; label: string; title: string }[] = [
    { mode: 'fts', label: 'Keyword', title: 'Every word, as typed' },
    { mode: 'hybrid', label: 'Hybrid', title: 'Keywords and meaning together' },
    { mode: 'vec', label: 'Meaning', title: 'Close in meaning, whatever the words' },
  ];

  const filterCount = $derived(historyFilterCount(input));
  let filtersOpen = $state(false);
  const hasQuery = $derived(input.query.trim() !== '');

  const focusWhenEmpty = (node: HTMLInputElement) => {
    if (node.value === '') node.focus();
  };

  function onKeydown(event: KeyboardEvent) {
    // A dialog over the screen (similar conversations) takes its own Escape.
    if (event.key !== 'Escape' || event.defaultPrevented || isOverlayOpen()) return;
    const target = event.target;
    if (target instanceof HTMLInputElement && target.value !== '') return;
    event.preventDefault();
    onClose();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<section class="screen" aria-label="Chat history">
  <header class="header">
    <IconButton icon={ArrowLeft} label="Close history" onclick={onClose} />
    <h1 class="title">History</h1>
    <IconButton icon={RefreshCw} label="Search again" onclick={onRefresh} />
  </header>

  <div class="controls">
    <div class="search" role="search">
      <TextInput
        type="search"
        placeholder="Search earlier chats"
        aria-label="Search the text of earlier chats"
        enterkeyhint="search"
        bind:value={
          () => input.query,
          (query: string) => {
            onInput({ query });
          }
        }
        {@attach focusWhenEmpty}
      />
    </div>
    <div class="row">
      <div class="modes" role="group" aria-label="How to match">
        {#each MODES as { mode, label, title } (mode)}
          <button
            type="button"
            class="mode"
            aria-pressed={input.mode === mode}
            {title}
            onclick={() => {
              onInput({ mode });
            }}
          >
            {label}
          </button>
        {/each}
      </div>
      <button
        type="button"
        class="filters-toggle"
        aria-expanded={filtersOpen}
        aria-controls="history-filters"
        onclick={() => {
          filtersOpen = !filtersOpen;
        }}
      >
        <Icon icon={SlidersHorizontal} size={16} />
        Filters{#if filterCount > 0}<span class="count">{filterCount}</span>{/if}
      </button>
    </div>
    {#if filtersOpen}
      <div class="filters" id="history-filters">
        <label class="field">
          <span class="label">Project</span>
          <Select
            value={input.project}
            options={[{ value: '', label: 'All projects' }, ...projects]}
            onChange={(project: string) => {
              onInput({ project });
            }}
          />
        </label>
        <label class="field">
          <span class="label">Account</span>
          <Select
            value={input.account}
            options={[{ value: '', label: 'All accounts' }, ...accounts]}
            onChange={(account: string) => {
              onInput({ account });
            }}
          />
        </label>
        <div class="dates">
          <label class="field">
            <span class="label">From</span>
            <TextInput
              type="date"
              bind:value={
                () => input.since,
                (since: string) => {
                  onInput({ since });
                }
              }
            />
          </label>
          <label class="field">
            <span class="label">To</span>
            <TextInput
              type="date"
              bind:value={
                () => input.until,
                (until: string) => {
                  onInput({ until });
                }
              }
            />
          </label>
        </div>
        <label class="check">
          <input
            type="checkbox"
            checked={input.mainOnly}
            onchange={(event) => {
              onInput({ mainOnly: event.currentTarget.checked });
            }}
          />
          Main chats only, without subagents
        </label>
        {#if filterCount > 0}
          <Button
            onclick={() => {
              onInput({ project: '', account: '', since: '', until: '', mainOnly: false });
            }}
          >
            Clear filters
          </Button>
        {/if}
      </div>
    {/if}
  </div>

  <div class="results" data-scroll-region>
    {#each notes as note (note.key)}
      <p class="note" class:failed={note.failed} role={note.failed ? 'alert' : undefined}>
        {note.text}
      </p>
    {/each}
    {#if hasQuery}
      <p class="status" aria-live="polite">
        {#if searching}<Spinner size={14} label="Searching" />{/if}
        {results.length === 0
          ? searching
            ? 'Searching…'
            : 'No matches.'
          : `${String(results.length)} conversation${results.length === 1 ? '' : 's'}`}
      </p>
      {#each results as group (group.key)}
        <HistoryResultCard
          {group}
          onOpen={(hit: string | null) => {
            onOpen(group.key, hit);
          }}
          onSimilar={(hit: string) => {
            onSimilar(group.key, hit);
          }}
        />
      {/each}
    {:else}
      <h2 class="section">Recent conversations</h2>
      {#if recentLoading && recent.length === 0}
        <p class="status"><Spinner size={14} /> Loading…</p>
      {/if}
      <ul class="recent">
        {#each recent as conversation (conversation.key)}
          <li>
            <button
              type="button"
              class="conversation"
              onclick={() => {
                onOpen(conversation.key, null);
              }}
            >
              <span class="name">{conversation.title}</span>
              <span class="facts">{conversation.facts.join(' · ')}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</section>

<style>
  .screen {
    --touch-min: 44px;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    width: 100%;
    max-width: 840px;
    margin: 0 auto;
  }

  .header {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    min-height: 56px;
    padding: 0 var(--space-2);
  }

  .title {
    flex: 1;
    margin: 0;
    font-size: 1.25rem;
    font-weight: var(--weight-medium);
  }

  .controls {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: var(--space-2);
    padding: 0 var(--space-4) var(--space-3);
    border-bottom: 1px solid var(--color-border);
  }

  .search :global(input) {
    min-height: var(--touch-min);
    font-size: var(--text-md);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .modes {
    display: inline-flex;
    padding: 2px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-pill);
  }

  button {
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .mode {
    min-height: 36px;
    padding: 0 var(--space-3);
    border-radius: var(--radius-pill);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .mode[aria-pressed='true'] {
    background: var(--color-accent-soft);
    color: var(--color-ink);
    font-weight: var(--weight-medium);
  }

  .filters-toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-height: 36px;
    padding: 0 var(--space-2);
    border-radius: var(--radius-sm);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .filters-toggle:hover,
  .filters-toggle[aria-expanded='true'] {
    background: var(--color-surface-hover);
    color: var(--color-ink);
  }

  .count {
    display: inline-grid;
    place-items: center;
    min-width: 18px;
    height: 18px;
    margin-left: var(--space-1);
    border-radius: var(--radius-pill);
    background: var(--color-accent);
    color: var(--color-ink-inverse);
    font-size: var(--text-xs);
  }

  .filters {
    display: grid;
    gap: var(--space-2);
  }

  .dates {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-2);
  }

  .field {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .field :global(select),
  .field :global(input) {
    min-height: var(--touch-min);
  }

  .label {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--touch-min);
    font-size: var(--text-sm);
  }

  .check input {
    width: 20px;
    height: 20px;
  }

  .results {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-3);
    min-height: 0;
    padding: var(--space-3) var(--space-4) calc(var(--space-5) + var(--safe-bottom));
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .status {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .note {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border: 1px dashed var(--color-border-strong);
    border-radius: var(--radius-md);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .note.failed {
    border-style: solid;
    border-color: var(--color-warning);
    background: var(--color-warning-soft);
    color: var(--color-ink);
  }

  .section {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .recent {
    display: flex;
    flex-direction: column;
    margin: 0 calc(-1 * var(--space-4));
    padding: 0;
    list-style: none;
  }

  .conversation {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    min-height: 56px;
    padding: var(--space-2) var(--space-4);
    text-align: left;
  }

  .conversation:hover {
    background: var(--color-surface-hover);
  }

  .name {
    overflow-wrap: anywhere;
  }

  .facts {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }
</style>
