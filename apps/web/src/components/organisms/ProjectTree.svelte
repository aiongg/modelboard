<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import Folder from '@lucide/svelte/icons/folder';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Plus from '@lucide/svelte/icons/plus';
  import type { ProjectId } from '@modelboard/shared';
  import type { Attachment } from 'svelte/attachments';
  import { SvelteSet } from 'svelte/reactivity';
  import type { WorkStat } from '../../lib/core/projectTree.ts';
  import Icon from '../atoms/Icon.svelte';
  import NavItemRow from '../molecules/NavItemRow.svelte';
  import type { NavItemView, NavProjectView, NavTreeView } from '../types.ts';

  /**
   * The projects of the shown group as a tree the owner collapses: folders, projects with what
   * is open in them, and a row folding the projects with nothing open. A faint line under each
   * level's chevron runs down beside what that level holds.
   */
  interface Props {
    nodes: readonly NavTreeView[];
    /** `navKey` of the task or chat on screen. */
    currentId: string | null;
    /** Whether the row with this key shows what it holds. */
    isOpen: (key: string) => boolean;
    onToggle: (key: string, open: boolean) => void;
    onSelect: (item: NavItemView) => void;
    /** "+" on a project row: a new chat in that project. */
    onNewIn: (project: ProjectId) => void;
    dragRow?: ((item: NavItemView) => Attachment<HTMLElement>) | undefined;
    /** The id of an item dragged by the pin drag, shown lifted. */
    lifted?: string | null;
    /** Finger-sized rows, with "+" always shown. */
    touch?: boolean;
  }

  let {
    nodes,
    currentId,
    isOpen,
    onToggle,
    onSelect,
    onNewIn,
    dragRow,
    lifted = null,
    touch = false,
  }: Props = $props();

  /** Projects whose whole list shows. */
  const all = new SvelteSet<string>();
</script>

{#snippet summary(stat: WorkStat)}
  {#if stat.needs > 0}
    <span
      class="sum needs"
      role="img"
      aria-label="{stat.needs} need you"
      title="{stat.needs} need you"
    >
      <Icon icon={CircleAlert} size={14} />{stat.needs}
    </span>
  {/if}
  {#if stat.failed > 0}
    <span
      class="sum failed"
      role="img"
      aria-label="{stat.failed} failed"
      title="{stat.failed} failed"
    >
      <Icon icon={CircleX} size={14} />{stat.failed}
    </span>
  {/if}
  {#if stat.working > 0}
    <span
      class="sum working"
      role="img"
      aria-label="{stat.working} working"
      title="{stat.working} working"
    >
      <Icon icon={LoaderCircle} size={14} />
    </span>
  {/if}
  <span class="count" title="Open tasks and chats">{stat.count}</span>
{/snippet}

{#snippet chev(open: boolean, hidden: boolean)}
  <span class="chev" class:open class:hidden><Icon icon={ChevronRight} size={14} /></span>
{/snippet}

{#snippet projectRow(node: NavProjectView, depth: number)}
  {@const expandable = node.items.length > 0}
  {@const open = expandable && isOpen(node.key)}
  <div class="row proj" class:touch style:--depth={depth}>
    <button
      type="button"
      class="main"
      aria-expanded={expandable ? open : undefined}
      onclick={() => {
        if (expandable) onToggle(node.key, !open);
      }}
    >
      {@render chev(open, !expandable)}
      <span class="chip" style:--project="var(--project-{node.color})" title={node.name}>
        {node.projectKey}
      </span>
      <span class="title">{node.name}</span>
      {#if node.machineName}<span class="machine" title="On {node.machineName}">
          {node.machineName}
        </span>{/if}
      {@render summary(node.stat)}
    </button>
    <button
      type="button"
      class="add"
      aria-label="New chat in {node.name}"
      title="New chat in {node.name}"
      onclick={() => {
        onNewIn(node.projectId);
      }}
    >
      <Icon icon={Plus} size={touch ? 20 : 14} />
    </button>
  </div>
  {#if open}
    {@const full = all.has(node.key)}
    {@const shown = full ? node.items : node.recent}
    {#if shown.length === 0}
      <div class="row none" class:touch style:--depth={depth + 1}>No recent chats</div>
    {/if}
    {#each shown as item (item.id)}
      <div class="item" class:lifted={lifted === item.id} style:--depth={depth + 1}>
        <NavItemRow
          {item}
          current={item.id === currentId}
          onSelect={() => {
            onSelect(item);
          }}
          drag={dragRow?.(item)}
          {touch}
        />
      </div>
    {/each}
    {#if node.recent.length < node.items.length}
      <button
        type="button"
        class="row more"
        class:touch
        style:--depth={depth + 1}
        onclick={() => {
          if (full) all.delete(node.key);
          else all.add(node.key);
        }}
      >
        {full ? 'Show less' : `Show all ${String(node.items.length)}`}
      </button>
    {/if}
  {/if}
{/snippet}

{#snippet level(list: readonly NavTreeView[], depth: number)}
  {#each list as node (node.key)}
    {#if node.kind === 'folder'}
      {@const open = isOpen(node.key)}
      <button
        type="button"
        class="row folder"
        class:touch
        aria-expanded={open}
        style:--depth={depth}
        onclick={() => {
          onToggle(node.key, !open);
        }}
      >
        {@render chev(open, false)}
        <span class="folder-icon"><Icon icon={Folder} size={14} /></span>
        <span class="title" class:ungrouped={node.ungrouped}>{node.name}</span>
        {@render summary(node.stat)}
      </button>
      {#if open}{@render level(node.children, depth + 1)}{/if}
    {:else if node.kind === 'quiet'}
      {@const open = isOpen(node.key)}
      <button
        type="button"
        class="row quiet"
        class:touch
        aria-expanded={open}
        style:--depth={depth}
        onclick={() => {
          onToggle(node.key, !open);
        }}
      >
        {@render chev(open, false)}
        <span class="title">
          {node.projects.length} quiet {node.projects.length === 1 ? 'project' : 'projects'}
        </span>
      </button>
      {#if open}
        {#each node.projects as project (project.key)}
          {@render projectRow(project, depth + 1)}
        {/each}
      {/if}
    {:else}
      {@render projectRow(node, depth)}
    {/if}
  {/each}
{/snippet}

<div class="tree">
  {@render level(nodes, 0)}
</div>

<style>
  .tree {
    display: flex;
    flex-direction: column;
    --indent: 12px;
    --guide: color-mix(in srgb, var(--color-ink) 13%, transparent);
  }

  .row,
  .item {
    position: relative;
  }

  /* Thread lines: one guide per level above the row, each under that level's chevron. */
  .row::before,
  .item::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc(var(--space-2) + 7px);
    z-index: 2;
    width: calc(var(--depth, 0) * var(--indent));
    background: repeating-linear-gradient(90deg, var(--guide) 0 1px, transparent 1px var(--indent));
    pointer-events: none;
  }

  /* A row being swiped slides over its own lines. */
  .item:has(:global([data-swipe]))::before {
    display: none;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: 32px;
    padding: var(--space-1) var(--space-2);
    padding-left: calc(var(--space-2) + var(--depth, 0) * var(--indent));
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-chat);
    text-align: left;
    cursor: pointer;
  }

  .row.touch {
    min-height: 48px;
  }

  button.row:hover,
  .proj:hover {
    background: var(--color-surface-hover);
  }

  .folder .title {
    font-weight: var(--weight-medium);
  }

  .title.ungrouped {
    color: var(--color-ink-muted);
    font-style: italic;
  }

  .quiet,
  .more,
  .none {
    color: var(--color-ink-muted);
  }

  .more,
  .none {
    font-size: var(--text-xs);
    padding-left: calc(var(--space-2) + var(--depth) * var(--indent) + 14px + var(--space-2));
  }

  .none {
    cursor: default;
  }

  /* A project row is two buttons: the row and "+". */
  .proj {
    padding: 0 0 0 calc(var(--space-2) + var(--depth, 0) * var(--indent));
  }

  .main {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    min-height: inherit;
    padding: var(--space-1) 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .item {
    padding-left: calc(var(--depth) * var(--indent));
  }

  .item.lifted {
    opacity: 0.35;
  }

  .chev {
    display: inline-flex;
    flex: none;
    color: var(--color-ink-muted);
    transition: rotate 120ms var(--ease-out);
  }

  .chev.open {
    rotate: 90deg;
  }

  .chev.hidden {
    visibility: hidden;
  }

  .folder-icon {
    display: inline-flex;
    flex: none;
    color: var(--color-ink-muted);
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip {
    flex: none;
    padding: 1px 5px;
    border-radius: 5px;
    background: color-mix(in srgb, var(--project) 14%, transparent);
    color: var(--project);
    font-family: var(--font-mono);
    font-size: 0.82em;
    font-weight: var(--weight-medium);
    line-height: 1.35;
  }

  .machine {
    flex: none;
    padding: 2px 4px;
    border: 1px solid var(--color-border-strong);
    border-radius: 4px;
    color: var(--color-ink-muted);
    font-size: 10px;
    line-height: 1;
  }

  .sum {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 2px;
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
  }

  .sum.needs {
    color: var(--color-warning);
  }

  .sum.failed {
    color: var(--color-danger);
  }

  .sum.working {
    color: var(--color-busy);
  }

  .sum.working :global(svg) {
    animation: spin 2.4s linear infinite;
  }

  @keyframes spin {
    to {
      rotate: 360deg;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .sum.working :global(svg) {
      animation: none;
    }
  }

  .count {
    flex: none;
    min-width: 1.6em;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  .add {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 24px;
    height: 24px;
    margin-right: var(--space-1);
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    cursor: pointer;
    /* Shown on hover or focus; keyboard users reach it all the same. */
    opacity: 0;
  }

  .proj:hover .add,
  .proj:focus-within .add,
  .add:focus-visible {
    opacity: 1;
  }

  .add:hover {
    background: var(--color-surface-active);
    color: var(--color-ink);
  }

  .touch .add {
    width: 48px;
    height: 48px;
    margin-right: 0;
    opacity: 1;
  }
</style>
