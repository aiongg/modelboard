<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
  import Pencil from '@lucide/svelte/icons/pencil';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import { GITHUB_TITLE_MAX, githubRepoUrl } from '@modelboard/shared';
  import { poll } from '../../lib/actions/poll.ts';
  import {
    GROUP_TITLES,
    NO_FILTER,
    WINDOWING_MIN_ROWS,
    addItemNumbers,
    filesLayout,
    groupItems,
    isFiltering,
    windowRows,
    type GithubEntry,
    type GithubFilter,
    type GithubGroupId,
  } from '../../lib/core/github.ts';
  import type {
    GithubDetailView,
    GithubDiffAccess,
    GithubSummaryAccess,
    GithubView,
  } from '../../lib/state/githubStore.svelte.ts';
  import ChipButton from '../atoms/ChipButton.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import GithubFileDiff from '../molecules/GithubFileDiff.svelte';
  import GithubItemRow from '../molecules/GithubItemRow.svelte';
  import GithubPrFiles from '../molecules/GithubPrFiles.svelte';
  import type { WindowControls } from '../types.ts';
  import NoteMarkdown from '../molecules/NoteMarkdown.svelte';

  interface Props {
    repo: string;
    items: readonly number[];
    /** The saved title; the repository shows when absent. */
    title?: string | undefined;
    /** Markdown shown under the header. */
    note?: string | undefined;
    /** Plain-text notes by item number. */
    itemNotes?: Readonly<Record<string, string>> | undefined;
    view: GithubView;
    /** From the `BoardWindow` around the window; null full screen. */
    controls: WindowControls | null;
    onRefresh: () => void;
    /** The loaded comments, reviews and checks of one row. */
    detail: (number: number) => GithubDetailView;
    /** Loads them for a row; `updatedAt` is the row's from the list. */
    onDetailLoad: (number: number, updatedAt: string | null) => void;
    /** Pull requests' changed files and diffs, for the Files tab. */
    diff: GithubDiffAccess;
    /** AI summaries: rows show a stored one's first sentence, the Summary tab all of it. */
    summaries: GithubSummaryAccess;
    onItemsChange: (items: number[]) => void;
    /** Saves a new title the user typed. */
    onTitleChange?: ((title: string) => void) | undefined;
    /** Full screen only. */
    onBack?: (() => void) | undefined;
    /** Absent where the list is not a window of its own, such as the context rail: no close button. */
    onClose?: (() => void) | undefined;
  }

  let {
    repo,
    items,
    title,
    note,
    itemNotes,
    view,
    controls,
    onRefresh,
    detail,
    onDetailLoad,
    diff,
    summaries,
    onItemsChange,
    onTitleChange,
    onBack,
    onClose,
  }: Props = $props();

  const POLL_MS = 60_000;

  let typed = $state('');

  // Heights in px the styles below and in `GithubItemRow` give a group header and a row,
  // without and with a summary's first line.
  const HEADER_PX = 32;
  const ROW_PX = 44;
  const ROW_GIST_PX = 60;
  const OVERSCAN_PX = 400;

  /** Local to this window and this visit: not saved. */
  let filter = $state<GithubFilter>({ ...NO_FILTER });
  /** Groups the user opened or closed; the rest follow `collapsedByDefault`. */
  let collapsed = $state<Partial<Record<GithubGroupId, boolean>>>({});
  /** The one row open in place. */
  let expanded = $state<number | null>(null);
  let expandedHeight = $state(ROW_PX);
  /** The file of the open row's PR whose diff shows; not saved. */
  let openPath = $state<string | null>(null);
  let width = $state(0);
  const layout = $derived(filesLayout(width));
  let scrollTop = $state(0);
  let viewHeight = $state(0);

  // Loads on mount and when the repository or the numbers change: `onRefresh` reads them.
  $effect(() => {
    onRefresh();
  });

  const infoByNumber = $derived(
    new Map(view.response?.ok ? view.response.items.map((i) => [i.number, i]) : []),
  );
  const problem = $derived(view.response?.ok === false ? view.response.message : view.networkError);

  const filtering = $derived(isFiltering(filter));
  const groups = $derived(groupItems(items, infoByNumber, filter));

  // Done stays shut until opened, except while filtering, so matches in it show.
  const isCollapsed = (id: GithubGroupId): boolean =>
    collapsed[id] ?? (id === 'done' && !filtering);

  const heightOf = (entry: GithubEntry): number =>
    entry.number === expanded
      ? expandedHeight
      : (itemNotes?.[String(entry.number)] ?? '').trim() !== '' ||
          summaries.state(entry.number).summary
        ? ROW_GIST_PX
        : ROW_PX;

  const shownRows = $derived(
    groups.reduce((sum, g) => sum + (isCollapsed(g.id) ? 0 : g.entries.length), 0),
  );
  const windowing = $derived(shownRows > WINDOWING_MIN_ROWS);

  /** Each group with the rows to render; long lists render only those near the visible part. */
  const sections = $derived.by(() => {
    let top = 0;
    return groups.map((group) => {
      const open = !isCollapsed(group.id);
      const heights = open ? group.entries.map(heightOf) : [];
      const listTop = top + HEADER_PX;
      top = listTop + heights.reduce((sum, h) => sum + h, 0);
      const range = windowing
        ? windowRows(heights, listTop, scrollTop, viewHeight, OVERSCAN_PX)
        : { start: 0, end: heights.length, before: 0, after: 0 };
      return { group, open, ...range, rows: group.entries.slice(range.start, range.end) };
    });
  });

  let editingTitle = $state(false);
  let titleDraft = $state('');
  let noteOpen = $state(false);
  let noteOverflows = $state(false);

  function startTitleEdit() {
    titleDraft = title ?? repo;
    editingTitle = true;
  }

  function commitTitle() {
    if (!editingTitle) return;
    editingTitle = false;
    const next = titleDraft.trim().slice(0, GITHUB_TITLE_MAX);
    if (next !== '' && next !== (title ?? repo)) onTitleChange?.(next);
  }

  // Past about three lines the note shows collapsed with a toggle.
  const NOTE_LINES_PX = 66;
  function measureNote(node: HTMLElement) {
    const measure = () => {
      noteOverflows = node.scrollHeight > NOTE_LINES_PX + 2;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }

  function toggleGroup(id: GithubGroupId) {
    collapsed[id] = !isCollapsed(id);
  }

  function toggleKind(kind: GithubFilter['kind']) {
    filter.kind = filter.kind === kind ? 'all' : kind;
  }

  /** The PR whose opened file's diff takes the whole window, on narrow windows. */
  const fullDiff = $derived.by(() => {
    if (layout !== 'full' || openPath === null || expanded === null) return null;
    const info = infoByNumber.get(expanded);
    return info?.type === 'pull_request' ? { pr: info, path: openPath } : null;
  });

  function expand(number: number | null) {
    expanded = number;
    openPath = null;
  }

  function remove(number: number) {
    if (expanded === number) expand(null);
    onItemsChange(items.filter((n) => n !== number));
  }

  function add(event: SubmitEvent) {
    event.preventDefault();
    const next = addItemNumbers(items, typed);
    typed = '';
    if (next.length !== items.length) onItemsChange(next);
  }

  const ARROWS: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };

  function onHandleKeydown(event: KeyboardEvent) {
    const move = ARROWS[event.key];
    if (!move || !controls) return;
    event.preventDefault();
    controls.nudge(move[0] * (event.shiftKey ? 4 : 1), move[1] * (event.shiftKey ? 4 : 1));
  }
</script>

<section
  class="github"
  bind:clientWidth={width}
  class:dragging={controls?.dragging}
  class:active={controls?.active}
  aria-label="GitHub: {repo}"
  {@attach poll(onRefresh, POLL_MS)}
>
  <header class="header" data-pan-ignore {@attach controls?.dragHandle ?? (() => undefined)}>
    {#if onBack}
      <IconButton icon={ArrowLeft} label="Back to the board" size="sm" onclick={onBack} />
    {:else}
      <button
        type="button"
        class="handle"
        aria-label="Move window (drag, or use the arrow keys)"
        onkeydown={onHandleKeydown}
      >
        <Icon icon={GitPullRequest} size={16} />
      </button>
    {/if}
    {#if editingTitle}
      <!-- svelte-ignore a11y_autofocus -->
      <input
        class="title-input"
        aria-label="Window title"
        maxlength={GITHUB_TITLE_MAX}
        bind:value={titleDraft}
        data-drag-ignore
        autofocus
        onblur={commitTitle}
        onkeydown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') commitTitle();
          if (e.key === 'Escape') editingTitle = false;
        }}
      />
    {:else}
      <a
        class="repo"
        href={githubRepoUrl(repo)}
        target="_blank"
        rel="noopener noreferrer"
        title={title === undefined ? undefined : repo}
        data-window-title
      >
        {title ?? repo}
        <Icon icon={ExternalLink} size={12} />
      </a>
    {/if}
    {#if onTitleChange && !editingTitle}
      <span data-drag-ignore>
        <IconButton icon={Pencil} label="Edit title" size="sm" onclick={startTitleEdit} />
      </span>
    {/if}
    <span class="actions" data-drag-ignore>
      <span class:spinning={view.loading}>
        <IconButton icon={RefreshCw} label="Refresh" size="sm" onclick={onRefresh} />
      </span>
      {#if onClose}
        <IconButton icon={X} label="Close window" size="sm" onclick={onClose} />
      {/if}
    </span>
  </header>

  {#if problem !== null}
    <p class="problem" role="alert">{problem}</p>
  {/if}

  {#if note !== undefined && note.trim() !== ''}
    <div class="note" data-drag-ignore>
      <div class="note-text" class:clamped={!noteOpen} {@attach measureNote}>
        <NoteMarkdown source={note} empty={false} />
      </div>
      {#if noteOverflows || noteOpen}
        <button
          type="button"
          class="note-toggle"
          aria-expanded={noteOpen}
          onclick={() => {
            noteOpen = !noteOpen;
          }}
        >
          {noteOpen ? 'Show less' : 'Show more'}
        </button>
      {/if}
    </div>
  {/if}

  {#if items.length > 0}
    <div class="filters" data-drag-ignore>
      <label class="search">
        <Icon icon={Search} size={14} />
        <input
          class="search-input"
          type="search"
          autocomplete="off"
          placeholder="Title, #number or label"
          aria-label="Filter by title, number or label"
          bind:value={filter.text}
        />
      </label>
      <div class="kinds" role="group" aria-label="Show only">
        <ChipButton
          on={filter.kind === 'pull_request'}
          onclick={() => {
            toggleKind('pull_request');
          }}
        >
          PRs
        </ChipButton>
        <ChipButton
          on={filter.kind === 'issue'}
          onclick={() => {
            toggleKind('issue');
          }}
        >
          Issues
        </ChipButton>
        <ChipButton
          on={filter.ciFailing}
          tone={filter.ciFailing ? 'danger' : 'neutral'}
          onclick={() => {
            filter.ciFailing = !filter.ciFailing;
          }}
        >
          CI failing
        </ChipButton>
      </div>
    </div>
  {/if}

  {#snippet row(entry: GithubEntry)}
    <GithubItemRow
      number={entry.number}
      info={entry.info}
      expanded={entry.number === expanded}
      detail={entry.number === expanded ? detail(entry.number) : null}
      summary={summaries.state(entry.number)}
      note={itemNotes?.[String(entry.number)]}
      onSummarize={(refresh: boolean) => {
        summaries.summarize(entry.number, refresh);
      }}
      onDetailLoad={(updatedAt: string | null) => {
        onDetailLoad(entry.number, updatedAt);
      }}
      onToggle={() => {
        expand(expanded === entry.number ? null : entry.number);
      }}
      onRemove={() => {
        remove(entry.number);
      }}
      files={entry.info?.type === 'pull_request' ? prFiles : undefined}
    />
    {#snippet prFiles()}
      {#if entry.info?.type === 'pull_request'}
        <GithubPrFiles
          pr={entry.info}
          access={diff}
          {openPath}
          {layout}
          onOpen={(path: string | null) => {
            openPath = path;
          }}
        />
      {/if}
    {/snippet}
  {/snippet}

  <div
    class="body"
    data-scroll-region
    data-pan-ignore
    data-drag-ignore
    bind:clientHeight={viewHeight}
    onscroll={(event) => {
      scrollTop = event.currentTarget.scrollTop;
    }}
  >
    {#if items.length === 0}
      <p class="empty">No issues or pull requests yet. Type their numbers below.</p>
    {:else if groups.length === 0}
      <p class="empty">Nothing matches the filter.</p>
    {:else}
      {#each sections as section (section.group.id)}
        <section class="group" aria-label={GROUP_TITLES[section.group.id]}>
          <h3 class="group-head" style:height="{HEADER_PX}px">
            <button
              type="button"
              class="group-toggle"
              data-group={section.group.id}
              aria-expanded={section.open}
              onclick={() => {
                toggleGroup(section.group.id);
              }}
            >
              <span class="chevron" class:open={section.open}>
                <Icon icon={ChevronRight} size={14} />
              </span>
              {GROUP_TITLES[section.group.id]}
              <span class="count">{section.group.entries.length}</span>
            </button>
          </h3>
          {#if section.open}
            <ul
              class="list"
              style:padding-top="{section.before}px"
              style:padding-bottom="{section.after}px"
            >
              {#each section.rows as entry (entry.number)}
                {#if entry.number === expanded}
                  <li bind:offsetHeight={expandedHeight}>{@render row(entry)}</li>
                {:else}
                  <li>{@render row(entry)}</li>
                {/if}
              {/each}
            </ul>
          {/if}
        </section>
      {/each}
    {/if}
  </div>

  <form class="add" data-drag-ignore onsubmit={add}>
    <input
      class="input"
      type="text"
      inputmode="numeric"
      autocomplete="off"
      placeholder="Add numbers, e.g. 12, 15"
      aria-label="Issue and pull request numbers to add"
      bind:value={typed}
    />
    <button type="submit" class="submit" disabled={typed.trim() === ''}>Add</button>
  </form>

  {#if fullDiff}
    <div class="full-diff">
      <GithubFileDiff
        pr={fullDiff.pr}
        access={diff}
        path={fullDiff.path}
        onBack={() => {
          openPath = null;
        }}
      />
    </div>
  {/if}
</section>

<style>
  .github {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-window);
    background: var(--color-surface);
    color: var(--color-ink);
    box-shadow: var(--shadow-window, var(--shadow-note));
    overflow: hidden;
    position: relative;
  }

  /* Over the list, which stays as it was scrolled for Back. */
  .full-diff {
    position: absolute;
    inset: var(--window-header-height) 0 0;
    z-index: 1;
  }

  .github.active {
    box-shadow: 0 0 0 1.5px var(--color-border-strong);
  }

  .header {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    height: var(--window-header-height);
    padding: 0 var(--space-1) 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .dragging .header {
    cursor: grabbing;
  }

  .handle {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--color-surface-hover);
    color: inherit;
    cursor: inherit;
  }

  .repo {
    display: inline-flex;
    flex: 1;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    overflow: hidden;
    padding: 0 var(--space-1);
    color: inherit;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-decoration: none;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title-input {
    flex: 1;
    min-width: 0;
    height: 28px;
    padding: 0 var(--space-1);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: inherit;
    font: inherit;
    font-size: var(--text-sm);
  }

  .note {
    flex: none;
    padding: var(--space-1) var(--space-3);
    border-bottom: 1px solid var(--color-border);
    font-size: var(--text-chat);
  }

  .note-text.clamped {
    max-height: 66px;
    overflow: hidden;
  }

  .note-text :global(.markdown > :last-child) {
    margin-bottom: 0;
  }

  .note-toggle {
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-ink-muted);
    font: inherit;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .repo:hover {
    text-decoration: underline;
  }

  .actions {
    display: inline-flex;
    flex: none;
  }

  .spinning {
    display: inline-flex;
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spinning {
      animation: none;
      opacity: 0.5;
    }
  }

  .problem {
    flex: none;
    margin: 0;
    padding: var(--space-2) var(--space-3);
    background: var(--color-danger-soft);
    color: var(--color-danger);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    touch-action: pan-y;
    overscroll-behavior: contain;
  }

  .filters {
    --touch-min: 40px;
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--color-border);
  }

  .search {
    display: flex;
    flex: 1 1 10rem;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    height: 32px;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    color: var(--color-ink-muted);
  }

  .search-input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
  }

  .search:focus-within {
    border-color: var(--color-accent);
  }

  .kinds {
    display: flex;
    flex: none;
    gap: var(--space-1);
  }

  .group-head {
    position: sticky;
    top: 0;
    z-index: 1;
    box-sizing: border-box;
    margin: 0;
    border-bottom: 1px solid var(--color-border);
    background: var(--color-surface);
  }

  .group-toggle {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    width: 100%;
    height: 100%;
    padding: 0 var(--space-3) 0 var(--space-2);
    border: 0;
    background: transparent;
    color: var(--color-ink-muted);
    font: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    text-align: left;
    cursor: pointer;
  }

  .group-toggle[data-group='attention'] {
    color: var(--color-danger);
  }

  .chevron {
    display: inline-grid;
    transition: transform var(--duration-fast) var(--ease-out);
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .count {
    margin-left: auto;
    font-variant-numeric: tabular-nums;
  }

  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .empty {
    margin: 0;
    padding: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .add {
    display: flex;
    gap: var(--space-2);
    flex: none;
    padding: var(--space-2) var(--space-3);
    padding-bottom: calc(var(--space-2) + var(--keyboard-safe-bottom, 0px));
    border-top: 1px solid var(--color-border);
  }

  .input {
    flex: 1;
    min-width: 0;
    height: 32px;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-sm);
  }

  .submit {
    flex: none;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--color-accent);
    color: var(--color-ink-inverse);
    font: inherit;
    font-size: var(--text-sm);
  }

  .submit:disabled {
    opacity: 0.4;
  }
</style>
