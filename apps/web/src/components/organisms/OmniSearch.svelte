<script lang="ts">
  import ChartColumn from '@lucide/svelte/icons/chart-column';
  import HistoryIcon from '@lucide/svelte/icons/history';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Bot from '@lucide/svelte/icons/bot';
  import Command from '@lucide/svelte/icons/command';
  import File from '@lucide/svelte/icons/file';
  import FileCode from '@lucide/svelte/icons/file-code';
  import FileDiff from '@lucide/svelte/icons/file-diff';
  import Folder from '@lucide/svelte/icons/folder';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import MessageSquarePlus from '@lucide/svelte/icons/message-square-plus';
  import Settings from '@lucide/svelte/icons/settings';
  import StickyNote from '@lucide/svelte/icons/sticky-note';
  import { untrack } from 'svelte';
  import { highlightRuns } from '../../lib/core/fuzzy.ts';
  import {
    OMNI_PREFIXES,
    parseOmniQuery,
    rankOmni,
    type OmniCandidate,
    type OmniScope,
    type OmniTarget,
  } from '../../lib/core/omniSearch.ts';
  import Dialog from '../atoms/Dialog.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import type { IconComponent } from '../types.ts';

  interface Props {
    open: boolean;
    /** What the box holds when it opens, e.g. `/` to search files. */
    initialQuery: string;
    /** Everything the box can find; ranked here as the query changes. */
    candidates: readonly OmniCandidate[];
    /** A project is shown, so the list ends with a "New chat" row. */
    canCreateChat: boolean;
    /** Files or folders are still loading. */
    loading: boolean;
    error: string | null;
    onQuery: (query: string) => void;
    onPick: (target: OmniTarget) => void;
    onClose: () => void;
  }

  let {
    open,
    initialQuery,
    candidates,
    canCreateChat,
    loading,
    error,
    onQuery,
    onPick,
    onClose,
  }: Props = $props();

  const LIMIT = 50;
  const SCOPE_LABELS: Record<Exclude<OmniScope, 'all'>, string> = {
    actions: 'Actions',
    chats: 'Chats',
    projects: 'Projects',
    files: 'Files',
    history: 'Chat text',
  };
  const PREFIX_HINTS = Object.entries(OMNI_PREFIXES).map(([prefix, scope]) => ({
    prefix,
    label: scope === 'all' ? '' : SCOPE_LABELS[scope],
  }));

  let query = $state('');
  let selected = $state(0);
  let input = $state<HTMLInputElement>();
  let list = $state<HTMLElement>();

  const parsed = $derived(parseOmniQuery(query));
  const results = $derived(rankOmni(parsed, candidates, { limit: LIMIT, canCreateChat }));

  function setQuery(next: string) {
    query = next;
    selected = 0;
    onQuery(next);
  }

  $effect(() => {
    if (!open) return;
    const start = initialQuery;
    untrack(() => {
      setQuery(start);
    });
    input?.focus();
    input?.setSelectionRange(start.length, start.length);
  });

  $effect(() => {
    list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  });

  function onKeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (results.length > 0) selected = (selected + step + results.length) % results.length;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const result = results[selected];
      if (result) onPick(result.candidate.target);
    }
  }

  function usePrefix(prefix: string) {
    setQuery(prefix);
    input?.focus();
  }

  const row = (target: OmniTarget): { icon: IconComponent; kind: string } => {
    switch (target.kind) {
      case 'project':
        return { icon: Folder, kind: 'Project' };
      case 'folder':
        return { icon: FolderPlus, kind: 'Folder' };
      case 'chat':
        return { icon: MessageSquare, kind: 'Closed chat' };
      case 'file':
        return { icon: File, kind: 'File' };
      case 'settings':
        return { icon: Settings, kind: 'Settings' };
      case 'action':
        return { icon: Command, kind: 'Action' };
      case 'newChat':
        return { icon: MessageSquarePlus, kind: 'New chat' };
      case 'history':
        return { icon: HistoryIcon, kind: 'History' };
      case 'usage':
        return { icon: ChartColumn, kind: 'Screen' };
      case 'window':
        switch (target.itemKind) {
          case 'agent':
            return { icon: Bot, kind: 'Chat' };
          case 'note':
            return { icon: StickyNote, kind: 'Note' };
          case 'file':
            return { icon: FileCode, kind: 'File window' };
          case 'github':
            return { icon: GitPullRequest, kind: 'GitHub' };
          case 'diff':
            return { icon: FileDiff, kind: 'Diff window' };
          default:
            return { icon: File, kind: 'Card' };
        }
    }
  };
</script>

<Dialog {open} {onClose} label="Search" placement="palette">
  <div class="omni" data-pan-ignore data-drag-ignore>
    <div class="field">
      <span class="close">
        <IconButton icon={ArrowLeft} label="Close search" size="sm" onclick={onClose} />
      </span>
      <TextInput
        bind:element={input}
        bind:value={() => query, setQuery}
        placeholder="Search chats, windows, files, projects"
        aria-label="Search"
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        enterkeyhint="go"
        role="combobox"
        aria-expanded="true"
        aria-controls="omni-list"
        aria-activedescendant={results.length > 0 ? `omni-${String(selected)}` : undefined}
        onkeydown={onKeydown}
      />
      {#if loading}<span class="loading"><Spinner /></span>{/if}
    </div>
    {#if query === ''}
      <div class="prefixes" aria-label="Narrow the search">
        {#each PREFIX_HINTS as hint (hint.prefix)}
          <button
            type="button"
            class="prefix"
            onpointerdown={(event) => {
              // Keep the focus, and the on-screen keyboard, on the input.
              event.preventDefault();
            }}
            onclick={() => {
              usePrefix(hint.prefix);
            }}
          >
            <kbd>{hint.prefix}</kbd>
            {hint.label}
          </button>
        {/each}
      </div>
    {/if}
    {#if error !== null}
      <p class="notice" role="alert">{error}</p>
    {/if}
    <ul class="results" id="omni-list" role="listbox" aria-label="Results" bind:this={list}>
      {#each results as result, index (result.candidate.key)}
        {@const view = row(result.candidate.target)}
        {@const candidate = result.candidate}
        <li id="omni-{index}" role="option" aria-selected={index === selected}>
          <button
            type="button"
            class="result"
            class:selected={index === selected}
            tabindex="-1"
            onpointerdown={(event) => {
              event.preventDefault();
            }}
            onclick={() => {
              onPick(candidate.target);
            }}
          >
            <span class="icon"><Icon icon={view.icon} size={16} /></span>
            <span class="text">
              <span class="title">
                {#if candidate.target.kind === 'newChat'}<span class="lead">New chat:</span>{/if}
                {#if candidate.target.kind === 'history'}<span class="lead">
                    Search chat text for
                  </span>{/if}
                {#each highlightRuns(candidate.title, result.titleHits) as run, runIndex (runIndex)}
                  {#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}
                {/each}
              </span>
              {#if candidate.detail !== null}
                <span class="detail">
                  {#each highlightRuns(candidate.detail, result.detailHits) as run, runIndex (runIndex)}
                    {#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}
                  {/each}
                </span>
              {/if}
            </span>
            <span class="kind">{view.kind}</span>
          </button>
        </li>
      {:else}
        <li class="notice">
          {#if loading}Loading…{:else if query === ''}Type to search{:else}Nothing found{/if}
        </li>
      {/each}
    </ul>
  </div>
</Dialog>

<style>
  .omni {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    flex: 1;
    min-height: 0;
    padding: var(--space-3);
  }

  .field {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
  }

  /* Phones have no Escape key and no backdrop to tap. */
  .close {
    display: none;
  }

  @media (max-width: 600px) {
    .close {
      display: inline-flex;
    }
  }

  .field :global(input) {
    min-height: var(--control-size);
    /* 16px or more, or iOS zooms in on focus. */
    font-size: max(16px, var(--text-md));
  }

  .loading {
    position: absolute;
    top: 50%;
    right: var(--space-2);
    translate: 0 -50%;
  }

  .prefixes {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    flex: none;
  }

  .prefix {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font: inherit;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .prefix:hover {
    background: var(--color-surface-hover);
  }

  kbd {
    font-family: var(--font-mono);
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
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: var(--control-size);
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .result:hover,
  .result.selected {
    background: var(--color-surface-hover);
  }

  .icon {
    display: inline-flex;
    flex: none;
    color: var(--color-ink-muted);
  }

  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }

  .title,
  .detail {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .lead {
    margin-right: var(--space-1);
    color: var(--color-ink-muted);
  }

  .detail {
    color: var(--color-ink-muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }

  .kind {
    flex: none;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  mark {
    background: none;
    color: var(--color-accent);
    font-weight: var(--weight-medium);
  }

  .notice {
    padding: var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    list-style: none;
  }
</style>
