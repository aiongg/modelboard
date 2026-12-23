<script lang="ts">
  import Archive from '@lucide/svelte/icons/archive';
  import Bot from '@lucide/svelte/icons/bot';
  import ChartColumn from '@lucide/svelte/icons/chart-column';
  import House from '@lucide/svelte/icons/house';
  import Menu from '@lucide/svelte/icons/menu';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Plus from '@lucide/svelte/icons/plus';
  import Search from '@lucide/svelte/icons/search';
  import Settings from '@lucide/svelte/icons/settings';
  import type { ProjectId } from '@modelboard/shared';
  import type { Attachment } from 'svelte/attachments';
  import { DRAG_SCROLL_ATTR } from '../../lib/actions/boardDrag.ts';
  import { NAV_PIN_ATTR, NAV_PINS_ATTR, NAV_REST_ATTR } from '../../lib/actions/navPinDrop.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import OverflowMenu from '../molecules/OverflowMenu.svelte';
  import NavItemRow from '../molecules/NavItemRow.svelte';
  import NavRowMenu from '../molecules/NavRowMenu.svelte';
  import { setNavRowActions } from '../molecules/navRowActions.ts';
  import IdlePinsFold from '../molecules/IdlePinsFold.svelte';
  import CardHitRow from '../molecules/CardHitRow.svelte';
  import PassageHitRow from '../molecules/PassageHitRow.svelte';
  import GroupSwitcher from '../molecules/GroupSwitcher.svelte';
  import NavViewSwitch from '../molecules/NavViewSwitch.svelte';
  import ProjectTree from './ProjectTree.svelte';
  import RecentList from './RecentList.svelte';
  import type { NavView, RecentList as RecentListData } from '../../lib/core/projectTree.ts';
  import type {
    GroupOptionView,
    NavItemView,
    NavPinDragView,
    NavRowActions,
    NavRowMenuView,
    MenuRow,
    NavTreeView,
    SearchResultView,
  } from '../types.ts';

  interface Props {
    /** The board is on screen. */
    onBoardPage: boolean;
    /** `navKey` of the task or chat on screen. */
    currentId: string | null;
    query: string;
    onQuery: (query: string) => void;
    /** Text of the search field's shortcut, e.g. "/". */
    searchHint?: string | undefined;
    /** The owner's groups, for the switcher at the top. */
    groups: readonly GroupOptionView[];
    /** The shown group: `all` or a group's id. */
    group: string;
    onGroup: (id: string) => void;
    onEditGroups: () => void;
    /** Pinned tasks and chats, above the tree, without the idle ones. */
    pinned: readonly NavItemView[];
    /** Pins with no activity for a while, folded into one row after the others. */
    idlePins?: readonly NavItemView[];
    /** `id`s of pinned rows just pinned or put back: they slide in, scroll into view and light up. */
    landed?: ReadonlySet<string>;
    /** The idle pins' fold is open. */
    idleOpen?: boolean;
    onIdleOpen?: (open: boolean) => void;
    /** "Unpin all" in the open fold. */
    onUnpinIdle?: () => void;
    /** Folders or Recent: what the list below the pinned rows shows. */
    view: NavView;
    onView: (view: NavView) => void;
    /** The shown group's folders and projects. */
    tree: readonly NavTreeView[];
    /** The shown group's open items that are not pinned, for Recent. */
    recent: RecentListData<NavItemView>;
    /** Whether the tree row with this key shows what it holds. */
    isNodeOpen: (key: string) => boolean;
    onNodeOpen: (key: string, open: boolean) => void;
    /** "+" on a project row: a new chat in that project. */
    onNewIn: (project: ProjectId) => void;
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
    onAgents: () => void;
    onUsage: () => void;
    onSettings: () => void;
    /** Marks Settings, and the menu button: Claude Code deletes chat history early. */
    settingsWarning: boolean;
    /** Use of the 5-hour plan limit, whole percent; null without a reading. */
    usagePercent: number | null;
    /** The plan limits are nearly used up. */
    usageWarn: boolean;
    /** The account other machines' new chats use now, "machine: account" per line. */
    usageAccounts?: readonly string[];
    onLogOut: () => void;
    /** Makes each row draggable: into or out of the pinned group, or onto the board. */
    dragRow?: ((item: NavItemView) => Attachment<HTMLElement>) | undefined;
    /** A row being dragged, and where it would land. */
    pinDrag?: NavPinDragView | null;
    /** What rows do besides opening: swipes, their menu, hover buttons and keys. */
    rowActions?: NavRowActions | undefined;
    /** A row's open menu. */
    rowMenu?: NavRowMenuView | null;
    onRowMenuDismiss?: () => void;
    /**
     * Small screens' home: the group switcher, "+" and the search field stay at the top, rows
     * are finger-sized, the switcher opens as a sheet, and there is no board.
     */
    compact?: boolean;
    /** The search field, for focusing it with `/` or Mod+K. */
    searchElement?: HTMLInputElement | undefined;
  }

  let {
    onBoardPage,
    currentId,
    query,
    onQuery,
    searchHint,
    groups,
    group,
    onGroup,
    onEditGroups,
    pinned,
    idlePins = [],
    landed = new Set(),
    idleOpen = false,
    onIdleOpen = () => undefined,
    onUnpinIdle = () => undefined,
    view,
    onView,
    tree,
    recent,
    isNodeOpen,
    onNodeOpen,
    onNewIn,
    results,
    searchPending = false,
    onSelect,
    onSelectResult,
    onBoard,
    onNew,
    onClosed,
    onAgents,
    onUsage,
    onSettings,
    settingsWarning,
    usagePercent,
    usageWarn,
    usageAccounts = [],
    onLogOut,
    dragRow,
    pinDrag = null,
    rowActions,
    rowMenu = null,
    onRowMenuDismiss = () => undefined,
    compact = false,
    searchElement = $bindable(),
  }: Props = $props();

  const menuRows = $derived<MenuRow[]>([
    { id: 'closed', label: 'Closed tasks', icon: Archive, onSelect: onClosed },
    { id: 'agents', label: 'Agents', icon: Bot, onSelect: onAgents },
    { id: 'usage', label: 'Usage', icon: ChartColumn, onSelect: onUsage },
    {
      id: 'settings',
      label: 'Settings',
      icon: Settings,
      warning: settingsWarning ? 'Claude Code deletes chat history early' : undefined,
      onSelect: onSettings,
    },
    { id: 'logout', label: 'Log out', icon: LogOut, onSelect: onLogOut },
  ]);

  const searching = $derived(query.trim() !== '');

  setNavRowActions(() => rowActions);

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

{#snippet row(item: NavItemView, pin = false)}
  <NavItemRow
    {item}
    inPins={pin}
    current={item.id === currentId}
    landed={pin && landed.has(item.id)}
    onSelect={() => {
      onSelect(item);
    }}
    drag={dragRow?.(item)}
    touch={compact}
  />
{/snippet}

<nav
  class="nav"
  class:compact
  aria-label="Tasks and chats"
  {...compact ? { [DRAG_SCROLL_ATTR]: '' } : {}}
>
  <div class="head">
    <div class="top">
      {#if !compact}
        <!-- The shell's side nav toggle sits in this space. -->
        <span class="toggle-space"></span>
      {/if}
      <GroupSwitcher
        {groups}
        value={group}
        onChange={onGroup}
        onEdit={onEditGroups}
        sheet={compact}
      />
      <span class="spacer"></span>
      {#if !compact}
        <IconButton
          icon={House}
          label="Board"
          size="sm"
          active={onBoardPage}
          aria-current={onBoardPage ? 'page' : undefined}
          onclick={onBoard}
        />
      {/if}
      <span class="new" style:--touch-min={compact ? '48px' : undefined}>
        <IconButton icon={Plus} label="New chat" size={compact ? 'md' : 'sm'} onclick={onNew} />
      </span>
      <button
        type="button"
        class="usage"
        class:warn={usageWarn}
        class:touch={compact}
        title={['Plan usage, 5-hour limit', ...usageAccounts].join('\n')}
        aria-label={[
          usagePercent === null ? 'Usage' : `Usage: ${String(usagePercent)}% of the 5-hour limit`,
          ...usageAccounts,
        ].join('. ')}
        onclick={onUsage}
      >
        <Icon icon={ChartColumn} size={14} />
        {#if usagePercent !== null}<span>{usagePercent}%</span>{/if}
      </button>
      <span class="new" style:--touch-min={compact ? '48px' : undefined}>
        <OverflowMenu
          label="Menu"
          icon={Menu}
          dot={settingsWarning}
          rows={menuRows}
          sheet={compact}
          width="220px"
        />
      </span>
    </div>

    <div class="find">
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
    </div>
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
        {#if pinned.length > 0 || idlePins.length > 0 || pinDrag !== null}
          <div class="pins" {...{ [NAV_PINS_ATTR]: '' }}>
            {#each pinned as item, i (item.id)}
              {#if dropAt === i}<span class="drop-gap"></span>{/if}
              <div
                class:lifted={pinDrag?.dragged === item.id}
                class:landing={landed.has(item.id)}
                {...{ [NAV_PIN_ATTR]: '' }}
              >
                {@render row(item, true)}
              </div>
            {/each}
            {#if pinned.length === 0 && pinDrag !== null}
              <p class="drop-zone" class:over={dropAt !== null}>Drop here to pin</p>
            {:else if dropAt === pinned.length}
              <span class="drop-gap"></span>
            {/if}
            {#if idlePins.length > 0}
              <IdlePinsFold
                count={idlePins.length}
                open={idleOpen}
                onToggle={onIdleOpen}
                onUnpinAll={onUnpinIdle}
                touch={compact}
              >
                {#each idlePins as item (item.id)}
                  <div
                    class:lifted={pinDrag?.dragged === item.id}
                    class:landing={landed.has(item.id)}
                  >
                    {@render row(item, true)}
                  </div>
                {/each}
              </IdlePinsFold>
            {/if}
            <hr class="divider" />
          </div>
        {/if}
        <div class="rest" class:over={unpinning} {...{ [NAV_REST_ATTR]: '' }}>
          <NavViewSwitch value={view} onChange={onView} touch={compact} />
          {#if view === 'recent'}
            <RecentList
              items={recent.items}
              recent={recent.recent}
              {currentId}
              {onSelect}
              {dragRow}
              lifted={pinDrag?.dragged ?? null}
              touch={compact}
            />
          {:else}
            <ProjectTree
              nodes={tree}
              {currentId}
              isOpen={isNodeOpen}
              onToggle={onNodeOpen}
              {onSelect}
              {onNewIn}
              {dragRow}
              lifted={pinDrag?.dragged ?? null}
              touch={compact}
            />
            {#if tree.length === 0}
              <p class="empty">No projects here.</p>
            {/if}
          {/if}
        </div>
      </div>
    {/if}
  </div>
  {#if rowMenu && rowActions}
    <NavRowMenu
      menu={rowMenu}
      onPin={rowActions.pin}
      onClose={rowActions.close}
      onDrop={rowActions.drop}
      onDismiss={onRowMenuDismiss}
      touch={compact}
    />
  {/if}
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
    scroll-padding-top: calc(2 * 48px + 3 * var(--space-1));
  }

  .head {
    flex: none;
  }

  .nav.compact .head {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--color-surface);
  }

  .compact .top {
    height: 48px;
    padding: 0 var(--space-1) 0 var(--space-2);
    border-bottom: 0;
  }

  .compact .find {
    padding: var(--space-1) var(--space-3);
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

  .usage {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    height: var(--control-size-sm);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .usage.touch {
    height: 48px;
  }

  .usage:hover {
    background: var(--color-surface-hover);
  }

  .usage.warn {
    color: var(--color-warning);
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

  /* A row just pinned opens its room, so the rows below move down to make it. */
  .landing {
    overflow: clip;
    animation: land-open 150ms var(--ease-out);
  }

  @keyframes land-open {
    from {
      max-height: 0;
    }

    to {
      max-height: 64px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .landing {
      animation: none;
    }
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
