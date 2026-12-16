<script lang="ts">
  import Archive from '@lucide/svelte/icons/archive';
  import ChartColumn from '@lucide/svelte/icons/chart-column';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import House from '@lucide/svelte/icons/house';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Plus from '@lucide/svelte/icons/plus';
  import Search from '@lucide/svelte/icons/search';
  import Settings from '@lucide/svelte/icons/settings';
  import type { ProjectId } from '@modelboard/shared';
  import type { Component } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { DRAG_SCROLL_ATTR } from '../../lib/actions/boardDrag.ts';
  import { NAV_PIN_ATTR, NAV_PINS_ATTR, NAV_REST_ATTR } from '../../lib/actions/navPinDrop.ts';
  import { splitOlder } from '../../lib/core/homeList.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import NavItemRow from '../molecules/NavItemRow.svelte';
  import CardHitRow from '../molecules/CardHitRow.svelte';
  import PassageHitRow from '../molecules/PassageHitRow.svelte';
  import ProjectFilter from '../molecules/ProjectFilter.svelte';
  import type {
    NavItemView,
    NavPinDragView,
    ProjectOptionView,
    SearchResultView,
  } from '../types.ts';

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
    /**
     * The other open tasks and chats, latest activity first; those idle for a day fold under
     * "Older".
     */
    rest: readonly NavItemView[];
    /** The "Older" fold is open. */
    olderOpen: boolean;
    onOlderOpen: (open: boolean) => void;
    /** Matches of a search, shown instead of the lists while the query is not empty. */
    results: readonly SearchResultView[];
    /** The server has not answered the search yet. */
    searchPending?: boolean;
    onSelect: (item: NavItemView) => void;
    /** A search result was picked: a row opens its task or chat, a card its task, a passage its chat. */
    onSelectResult: (result: SearchResultView) => void;
    onBoard: () => void;
    onNew: () => void;
    onClosed: () => void;
    onUsage: () => void;
    onSettings: () => void;
    /** Marks Settings: Claude Code deletes chat history early. */
    settingsWarning: boolean;
    onLogOut: () => void;
    /** Makes each row draggable: into or out of the pinned group, or onto the board. */
    dragRow?: ((item: NavItemView) => Attachment<HTMLElement>) | undefined;
    /** A row being dragged, and where it would land. */
    pinDrag?: NavPinDragView | null;
    /**
     * Small screens' home: the search row stays at the top with "+" beside it, rows are
     * finger-sized, the project filter opens as a sheet, and there is no board.
     */
    compact?: boolean;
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
    olderOpen,
    onOlderOpen,
    results,
    searchPending = false,
    onSelect,
    onSelectResult,
    onBoard,
    onNew,
    onClosed,
    onUsage,
    onSettings,
    settingsWarning,
    onLogOut,
    dragRow,
    pinDrag = null,
    compact = false,
    searchElement = $bindable(),
  }: Props = $props();

  const searching = $derived(query.trim() !== '');

  // Rows cross into "Older" as time passes, not only when the list changes.
  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => {
      now = Date.now();
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  });
  const split = $derived(splitOlder(rest, now));

  const dropAt = $derived(pinDrag?.drop?.kind === 'pin' ? pinDrag.drop.at : null);
  const unpinning = $derived(pinDrag?.drop?.kind === 'unpin');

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

{#snippet link(
  icon: Component,
  label: string,
  onclick: () => void,
  current = false,
  warning = false,
)}
  <button
    type="button"
    class="link"
    class:current
    aria-current={current ? 'page' : undefined}
    {onclick}
  >
    <span class="link-icon"><Icon {icon} size={compact ? 20 : 16} /></span>
    <span class="link-label">{label}</span>
    {#if warning}
      <span class="warning-dot" title="Claude Code deletes chat history early"></span>
    {/if}
  </button>
{/snippet}

<nav
  class="nav"
  class:compact
  aria-label="Tasks and chats"
  {...compact ? { [DRAG_SCROLL_ATTR]: '' } : {}}
>
  {#if !compact}
    <div class="top">
      <!-- The shell's side nav toggle sits in this space. -->
      <span class="toggle-space"></span>
      <button
        type="button"
        class="board"
        class:current={onBoardPage}
        aria-current={onBoardPage ? 'page' : undefined}
        onclick={onBoard}
      >
        <Icon icon={House} size={16} />
        Board
      </button>
      <span class="spacer"></span>
      <IconButton icon={Plus} label="New" size="sm" onclick={onNew} />
    </div>
  {/if}

  <div class="find">
    <ProjectFilter {projects} value={projectFilter} onChange={onProjectFilter} sheet={compact} />
    <span class="search">
      <span class="search-icon"><Icon icon={Search} size={16} /></span>
      <TextInput
        type="search"
        placeholder={searchHint ? `Search  ${searchHint}` : 'Search'}
        aria-label="Search everything"
        bind:element={searchElement}
        bind:value={() => query, onQuery}
        onkeydown={onSearchKeydown}
      />
    </span>
    {#if compact}
      <span class="new" style:--touch-min="48px">
        <IconButton icon={Plus} label="New" size="md" onclick={onNew} />
      </span>
    {/if}
  </div>

  <div class="lists" {...compact ? {} : { [DRAG_SCROLL_ATTR]: '' }}>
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
                  path={result.path}
                  title={result.title}
                  snippet={result.snippet}
                  onSelect={() => {
                    onSelectResult(result);
                  }}
                />
              {:else if result.kind === 'passage'}
                <PassageHitRow
                  title={result.title}
                  runs={result.runs}
                  touch={compact}
                  onSelect={() => {
                    onSelectResult(result);
                  }}
                />
              {:else}
                <NavItemRow
                  showKind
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
      </section>
    {:else}
      <div class="rows">
        {#if pinned.length > 0 || pinDrag !== null}
          <div class="pins" {...{ [NAV_PINS_ATTR]: '' }}>
            {#each pinned as item, i (item.id)}
              {#if dropAt === i}<span class="drop-gap"></span>{/if}
              <div class:lifted={pinDrag?.dragged === item.id} {...{ [NAV_PIN_ATTR]: '' }}>
                {@render row(item)}
              </div>
            {/each}
            {#if pinned.length === 0}
              <p class="drop-zone" class:over={dropAt !== null}>Drop here to pin</p>
            {:else if dropAt === pinned.length}
              <span class="drop-gap"></span>
            {/if}
            {#if pinned.length > 0 && rest.length > 0}<hr class="divider" />{/if}
          </div>
        {/if}
        <div class="rest" class:over={unpinning} {...{ [NAV_REST_ATTR]: '' }}>
          {#each split.recent as item (item.id)}
            <div class:lifted={pinDrag?.dragged === item.id}>{@render row(item)}</div>
          {/each}
          {#if pinned.length === 0 && rest.length === 0}
            <p class="empty">No open tasks here.</p>
          {/if}
          {#if split.older.length > 0}
            <button
              type="button"
              class="link fold"
              class:open={olderOpen}
              aria-expanded={olderOpen}
              onclick={() => {
                onOlderOpen(!olderOpen);
              }}
            >
              <span class="link-icon chevron"><Icon icon={ChevronRight} size={16} /></span>
              <span class="link-label">Older · {split.older.length}</span>
            </button>
            {#if olderOpen}
              {#each split.older as item (item.id)}
                <div class:lifted={pinDrag?.dragged === item.id}>{@render row(item)}</div>
              {/each}
            {/if}
          {/if}
        </div>
        <hr class="divider" />
        {@render link(Archive, 'Closed tasks', onClosed, onClosedPage)}
        {@render link(ChartColumn, 'Usage', onUsage)}
        {@render link(Settings, 'Settings', onSettings, false, settingsWarning)}
        {@render link(LogOut, 'Log out', onLogOut)}
      </div>
    {/if}
  </div>
</nav>

<style>
  .nav {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

  /* A phone's home: one scroll, the search row stays. */
  .nav.compact {
    overflow-y: auto;
    /* The sticky search row; a drag scrolls up from below it. */
    scroll-padding-top: calc(48px + 2 * var(--space-1));
  }

  .nav.compact .find {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3);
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

  .board {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    height: var(--control-size-sm);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-chat);
    font-weight: var(--weight-medium);
    cursor: pointer;
  }

  .board:hover {
    background: var(--color-surface-hover);
  }

  .board.current {
    background: var(--color-surface-active);
  }

  .find {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-3) var(--space-2);
  }

  .search {
    position: relative;
    display: flex;
    flex: 1;
    min-width: 0;
  }

  .search-icon {
    position: absolute;
    top: 50%;
    left: var(--space-3);
    display: inline-flex;
    color: var(--color-ink-muted);
    pointer-events: none;
    transform: translateY(-50%);
  }

  .search :global(.input) {
    height: var(--control-size-sm);
    padding-left: calc(var(--space-3) + 16px + var(--space-2));
    border-color: var(--color-border-strong);
    border-radius: var(--radius-md);
  }

  .compact .search :global(.input) {
    height: 48px;
  }

  .search :global(.input:focus) {
    border-color: var(--color-accent);
    outline: none;
  }

  .new {
    display: inline-flex;
    flex: none;
  }

  .link {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: 32px;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-chat);
    text-align: left;
    cursor: pointer;
  }

  .compact .link {
    min-height: 48px;
  }

  .link:hover {
    background: var(--color-surface-hover);
  }

  .link.current {
    background: var(--color-surface-active);
  }

  .link-icon {
    display: inline-flex;
    flex: none;
    justify-content: center;
    width: 16px;
    color: var(--color-ink-muted);
  }

  .compact .link-icon {
    width: 20px;
  }

  .link-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .fold {
    color: var(--color-ink-muted);
  }

  .chevron {
    transition: rotate 120ms var(--ease-out);
  }

  .fold.open .chevron {
    rotate: 90deg;
  }

  .warning-dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--color-warning);
  }

  .lists {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-1) var(--space-2) calc(var(--space-4) + var(--safe-bottom));
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .heading {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-chat);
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

  .pins,
  .rest {
    display: flex;
    flex-direction: column;
  }

  .rest {
    border-radius: var(--radius-sm);
    transition: background-color 120ms var(--ease-out);
  }

  /* A pinned row dropped here unpins. */
  .rest.over {
    background: color-mix(in srgb, var(--color-accent) 8%, transparent);
  }

  .lifted {
    opacity: 0.35;
  }

  /*
   * A row's room at the drop position, under the finger or pointer, so the rows around it move
   * apart while the dragged row covers it.
   */
  .drop-gap {
    display: flex;
    flex: none;
    align-items: center;
    height: 32px;
    padding: 0 var(--space-2);
  }

  .compact .drop-gap {
    height: 48px;
  }

  .drop-gap::before {
    content: '';
    flex: 1;
    height: 2px;
    border-radius: 1px;
    background: var(--color-accent);
  }

  .drop-zone {
    margin: var(--space-1) 0;
    padding: var(--space-3);
    border: 1px dashed var(--color-border-strong);
    border-radius: var(--radius-md);
    color: var(--color-ink-muted);
    font-size: var(--text-chat);
    text-align: center;
  }

  .drop-zone.over {
    border-color: var(--color-accent);
    background: color-mix(in srgb, var(--color-accent) 8%, transparent);
    color: var(--color-ink);
  }

  .divider {
    flex: none;
    width: calc(100% - 2 * var(--space-2));
    margin: var(--space-1) var(--space-2);
    border: 0;
    border-top: 1px solid var(--color-border);
  }

  .empty {
    margin: 0;
    padding: var(--space-1) var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-chat);
  }
</style>
