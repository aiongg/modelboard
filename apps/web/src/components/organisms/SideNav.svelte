<script lang="ts">
  import Archive from '@lucide/svelte/icons/archive';
  import TextSearch from '@lucide/svelte/icons/text-search';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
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
  import type { NavItemView, ProjectChipView, SearchResultView } from '../types.ts';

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
    projects: readonly ProjectChipView[];
    /** The project the lists are narrowed to; null for all. */
    projectFilter: ProjectId | null;
    onProjectFilter: (id: ProjectId | null) => void;
    recent: readonly NavItemView[];
    todos: readonly NavItemView[];
    /** Every open task and chat. */
    all: readonly NavItemView[];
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
    /** A long press on a row, e.g. to pin or unpin it on a phone. */
    holdRow?: ((item: NavItemView) => Attachment<HTMLElement>) | undefined;
    /**
     * Small screens' home: the top row titles the screen, the whole list scrolls as one, rows
     * are finger-sized, and `board` shows above the search.
     */
    compact?: boolean;
    /** Above the search while no search is typed: a phone's board rows. */
    board?: Snippet | undefined;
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
    recent,
    todos,
    all,
    results,
    searchPending = false,
    onSelect,
    onSelectResult,
    onSearchChatText,
    onBoard,
    onNew,
    onClosed,
    dragRow,
    holdRow,
    compact = false,
    board,
    footer,
    searchElement = $bindable(),
  }: Props = $props();

  let todosOpen = $state(false);
  let allOpen = $state(false);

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

{#snippet rows(items: readonly NavItemView[])}
  <div class="rows">
    {#each items as item (item.id)}
      <NavItemRow
        {item}
        current={item.id === currentId}
        onSelect={() => {
          onSelect(item);
        }}
        drag={dragRow?.(item) ?? holdRow?.(item)}
        touch={compact}
      />
    {/each}
  </div>
{/snippet}

{#snippet fold(label: string, items: readonly NavItemView[], open: boolean, toggle: () => void)}
  <section class="section">
    <button type="button" class="fold" aria-expanded={open} onclick={toggle}>
      <span class="chevron" class:open><Icon icon={ChevronRight} size={14} /></span>
      <span class="heading">{label}</span>
      <span class="count">{items.length}</span>
    </button>
    {#if open}
      {#if items.length > 0}
        {@render rows(items)}
      {:else}
        <p class="empty">None.</p>
      {/if}
    {/if}
  </section>
{/snippet}

<nav class="nav" class:compact aria-label="Tasks and chats">
  <div class="top">
    {#if compact}
      <h1 class="screen-title">Board</h1>
    {:else}
      <!-- The shell's side nav toggle sits in this space. -->
      <span class="toggle-space"></span>
      <button
        type="button"
        class="board-link"
        class:current={onBoardPage}
        aria-current={onBoardPage ? 'page' : undefined}
        onclick={onBoard}
      >
        <Icon icon={LayoutGrid} size={16} />
        Board
      </button>
    {/if}
    <IconButton icon={Plus} label="New" size={compact ? 'md' : 'sm'} onclick={onNew} />
  </div>

  {#if board && !searching}
    <div class="board">{@render board()}</div>
  {/if}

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

  {#if projects.length > 1}
    <div class="chips" role="group" aria-label="Project">
      <button
        type="button"
        class="chip"
        aria-pressed={projectFilter === null}
        onclick={() => {
          onProjectFilter(null);
        }}
      >
        All
      </button>
      {#each projects as project (project.id)}
        <button
          type="button"
          class="chip"
          style:--project="var(--project-{project.color})"
          title={project.label}
          aria-pressed={projectFilter === project.id}
          onclick={() => {
            onProjectFilter(projectFilter === project.id ? null : project.id);
          }}
        >
          <span class="swatch"></span>
          {project.key}
        </button>
      {/each}
    </div>
  {/if}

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
                  drag={dragRow?.(result.item) ?? holdRow?.(result.item)}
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
      <section class="section">
        <h2 class="heading label">Recent</h2>
        {#if recent.length > 0}
          {@render rows(recent)}
        {:else}
          <p class="empty">Tasks and chats you open show here.</p>
        {/if}
      </section>
      {@render fold('To-dos', todos, todosOpen, () => {
        todosOpen = !todosOpen;
      })}
      {@render fold('Show all', all, allOpen, () => {
        allOpen = !allOpen;
      })}
    {/if}
  </div>

  <footer class="footer">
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
    padding: 0 var(--space-2) 0 var(--space-4);
    background: var(--color-surface);
  }

  .nav.compact .lists {
    flex: none;
    overflow: visible;
  }

  .screen-title {
    flex: 1;
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .board {
    flex: none;
    padding: var(--space-2) var(--space-2) 0;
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

  .board-link,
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

  .board-link {
    flex: 1;
    font-weight: var(--weight-medium);
  }

  .board-link:hover,
  .link:hover {
    background: var(--color-surface-hover);
  }

  .board-link.current,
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

  .chips {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: var(--space-1);
    padding: 0 var(--space-3) var(--space-2);
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 24px;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .chip:hover {
    background: var(--color-surface-hover);
  }

  .chip[aria-pressed='true'] {
    border-color: var(--color-border-strong);
    background: var(--color-surface-active);
    color: var(--color-ink);
  }

  .swatch {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
    background: var(--project);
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

  .fold {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-height: 28px;
    padding: 0 var(--space-2) 0 var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    cursor: pointer;
  }

  .fold:hover {
    background: var(--color-surface-hover);
  }

  .chevron {
    display: inline-flex;
    color: var(--color-ink-muted);
    transition: transform var(--duration-fast) var(--ease-out);
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .count {
    margin-left: auto;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
  }

  .rows {
    display: flex;
    flex-direction: column;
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
