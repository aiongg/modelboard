<script lang="ts">
  import Archive from '@lucide/svelte/icons/archive';
  import TextSearch from '@lucide/svelte/icons/text-search';
  import LayoutGrid from '@lucide/svelte/icons/layout-grid';
  import Plus from '@lucide/svelte/icons/plus';
  import type { ProjectId } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import NavItemRow from '../molecules/NavItemRow.svelte';
  import CardHitRow from '../molecules/CardHitRow.svelte';
  import ProjectFilter from '../molecules/ProjectFilter.svelte';
  import type { NavItemView, ProjectOptionView, SearchResultView } from '../types.ts';

  interface Props {
    /** The board is on screen. */
    onBoardPage: boolean;
    /** `navKey` of the task or chat on screen. */
    currentId: string | null;
    /** The Closed list is on screen. */
    onClosedPage: boolean;
    query: string;
    onQuery: (query: string) => void;
    /** Text of the search field's shortcut, e.g. "/". */
    searchHint?: string | undefined;
    projects: readonly ProjectOptionView[];
    /** The project the list is narrowed to; null for all. */
    projectFilter: ProjectId | null;
    onProjectFilter: (id: ProjectId | null) => void;
    /** Pinned tasks and chats, above a divider. */
    pinned: readonly NavItemView[];
    /** The other open tasks and chats, latest activity first. */
    rest: readonly NavItemView[];
    /** Matches of a search, shown instead of the lists while the query is not empty. */
    results: readonly SearchResultView[];
    /** The server has not answered the search yet. */
    searchPending?: boolean;
    onSelect: (item: NavItemView) => void;
    /** A search result was picked: a row opens its task or chat, a card its task. */
    onSelectResult: (result: SearchResultView) => void;
    /** Searches the text of earlier chats for the query. */
    onSearchChatText: (query: string) => void;
    onBoard: () => void;
    onNew: () => void;
    onClosed: () => void;
    /** Makes each row draggable, e.g. onto the board. */
    dragRow?: ((item: NavItemView) => Attachment<HTMLElement>) | undefined;
    /**
     * Small screens' home: the whole list scrolls as one, rows are finger-sized, the project
     * filter opens as a sheet, and there is no board.
     */
    compact?: boolean;
    /** Below Closed: settings and the other pages. */
    footer: Snippet;
    /** The search field, for focusing it with `/` or Mod+K. */
    searchElement?: HTMLInputElement | undefined;
  }

  let {
    onBoardPage,
    currentId,
    onClosedPage,
    query,
    onQuery,
    searchHint,
    projects,
    projectFilter,
    onProjectFilter,
    pinned,
    rest,
    results,
    searchPending = false,
    onSelect,
    onSelectResult,
    onSearchChatText,
    onBoard,
    onNew,
    onClosed,
    dragRow,
    compact = false,
    footer,
    searchElement = $bindable(),
  }: Props = $props();

  const searching = $derived(query.trim() !== '');

  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && query !== '') {
      event.preventDefault();
      onQuery('');
      return;
    }
    if (event.key !== 'Enter') return;
    const first = results[0];
    if (!first) return;
    event.preventDefault();
    onSelectResult(first);
  }
</script>

{#snippet row(item: NavItemView)}
  <NavItemRow
    {item}
    current={item.id === currentId}
    onSelect={() => {
      onSelect(item);
    }}
    drag={dragRow?.(item)}
    touch={compact}
  />
{/snippet}

<nav class="nav" class:compact aria-label="Tasks and chats">
  <div class="top">
    {#if !compact}
      <!-- The shell's side nav toggle sits in this space. -->
      <span class="toggle-space"></span>
    {/if}
    <ProjectFilter {projects} value={projectFilter} onChange={onProjectFilter} sheet={compact} />
    <span class="spacer"></span>
    <IconButton icon={Plus} label="New" size={compact ? 'md' : 'sm'} onclick={onNew} />
  </div>

  <div class="search">
    <TextInput
      type="search"
      placeholder={searchHint ? `Search  ${searchHint}` : 'Search'}
      aria-label="Search tasks and chats"
      bind:element={searchElement}
      bind:value={() => query, onQuery}
      onkeydown={onSearchKeydown}
    />
  </div>

  <div class="lists">
    {#if searching}
      <section class="section">
        <h2 class="heading label">Results</h2>
        {#if results.length > 0}
          <div class="rows">
            {#each results as result (result.id)}
              {#if result.kind === 'card'}
                <CardHitRow
                  projectKey={result.projectKey}
                  color={result.color}
                  number={result.number}
                  title={result.title}
                  snippet={result.snippet}
                  onSelect={() => {
                    onSelectResult(result);
                  }}
                />
              {:else}
                <NavItemRow
                  item={result.item}
                  snippet={result.snippet}
                  current={result.item.id === currentId}
                  onSelect={() => {
                    onSelectResult(result);
                  }}
                  drag={dragRow?.(result.item)}
                  touch={compact}
                />
              {/if}
            {/each}
          </div>
        {:else}
          <p class="empty">{searchPending ? 'Searching…' : 'Nothing matches.'}</p>
        {/if}
        <button
          type="button"
          class="chat-text"
          onclick={() => {
            onSearchChatText(query.trim());
          }}
        >
          <Icon icon={TextSearch} size={14} />
          <span class="chat-text-label">Search chat text for “{query.trim()}”</span>
        </button>
      </section>
    {:else}
      {#if pinned.length > 0 || rest.length > 0}
        <div class="rows">
          {#each pinned as item (item.id)}{@render row(item)}{/each}
          {#if pinned.length > 0 && rest.length > 0}<hr class="divider" />{/if}
          {#each rest as item (item.id)}{@render row(item)}{/each}
        </div>
      {:else}
        <p class="empty">No open tasks here.</p>
      {/if}
    {/if}
  </div>

  <footer class="footer">
    {#if !compact}
      <button
        type="button"
        class="link"
        class:current={onBoardPage}
        aria-current={onBoardPage ? 'page' : undefined}
        onclick={onBoard}
      >
        <Icon icon={LayoutGrid} size={16} />
        Board
      </button>
    {/if}
    <button
      type="button"
      class="link"
      class:current={onClosedPage}
      aria-current={onClosedPage ? 'page' : undefined}
      onclick={onClosed}
    >
      <Icon icon={Archive} size={16} />
      Closed
    </button>
    {@render footer()}
  </footer>
</nav>

<style>
  .nav {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

  /* A phone's home: one scroll, the top row stays. */
  .nav.compact {
    overflow-y: auto;
  }

  .nav.compact .top {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--color-surface);
  }

  .nav.compact .lists {
    flex: none;
    overflow: visible;
  }

  .top {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    height: var(--header-height);
    padding: 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
  }

  .toggle-space {
    flex: none;
    width: var(--control-size-sm);
  }

  .spacer {
    flex: 1;
  }

  .link {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--control-size-sm);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .link:hover {
    background: var(--color-surface-hover);
  }

  .link.current {
    background: var(--color-surface-active);
  }

  .chat-text {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: 32px;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .chat-text:hover {
    background: var(--color-surface-hover);
    color: var(--color-ink);
  }

  .chat-text-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .search {
    flex: none;
    padding: var(--space-3) var(--space-3) var(--space-2);
  }

  .lists {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-2) var(--space-2) var(--space-4);
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .heading {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .label {
    padding: 0 var(--space-2) var(--space-1);
  }

  .rows {
    display: flex;
    flex-direction: column;
  }

  .divider {
    width: calc(100% - 2 * var(--space-2));
    margin: var(--space-1) var(--space-2);
    border: 0;
    border-top: 1px solid var(--color-border);
  }

  .empty {
    margin: 0;
    padding: var(--space-1) var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .footer {
    display: flex;
    flex: none;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: var(--space-2) var(--space-2) calc(var(--space-2) + var(--safe-bottom));
    border-top: 1px solid var(--color-border);
  }
</style>
