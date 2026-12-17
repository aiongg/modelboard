<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import FoldHorizontal from '@lucide/svelte/icons/fold-horizontal';
  import PanelLeft from '@lucide/svelte/icons/panel-left';
  import PanelLeftClose from '@lucide/svelte/icons/panel-left-close';
  import UnfoldHorizontal from '@lucide/svelte/icons/unfold-horizontal';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import type { PathCrumb } from '../../lib/core/files.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import FileViewerMenu from '../molecules/FileViewerMenu.svelte';

  interface Props {
    /** The path's crumbs, the project folder first. */
    crumbs: readonly PathCrumb[];
    /** Full screen on a phone: 48 px targets, back and forward in the menu. */
    touch: boolean;
    sidebarShows: boolean;
    onToggleSidebar: () => void;
    /** Whether the fit width button shows. */
    canFit: boolean;
    /** The width was fitted, so the button restores it. */
    fitted: boolean;
    onFit: () => void;
    canBack: boolean;
    canForward: boolean;
    onBack: () => void;
    onForward: () => void;
    /** A folder crumb was pressed: show it in the sidebar's tree. */
    onRevealFolder: (folder: string) => void;
    /** The file is Markdown, so it can show rendered or as source. */
    markdown: boolean;
    markdownSource: boolean;
    onToggleSource: () => void;
    onOpenInNewWindow?: (() => void) | undefined;
    canOpenInNewWindow: boolean;
    /** Where the shown file downloads from; null for a folder. */
    downloadUrl: string | null;
    /** Before the path: a window's grip, a back button. */
    leading?: Snippet | undefined;
    /** After the actions: a close button. */
    trailing?: Snippet | undefined;
    /** Dragging the header moves the window around the viewer. */
    dragHandle?: Attachment<HTMLElement> | undefined;
  }

  let {
    crumbs,
    touch,
    sidebarShows,
    onToggleSidebar,
    canFit,
    fitted,
    onFit,
    canBack,
    canForward,
    onBack,
    onForward,
    onRevealFolder,
    markdown,
    markdownSource,
    onToggleSource,
    onOpenInNewWindow,
    canOpenInNewWindow,
    downloadUrl,
    leading,
    trailing,
    dragHandle,
  }: Props = $props();

  /** Keeps the end of a long path in view. */
  const scrollToEnd: Attachment<HTMLElement> = (node) => {
    // Reads `crumbs`, so it runs again when the path changes.
    if (crumbs.length > 0) node.scrollLeft = node.scrollWidth;
  };
</script>

<header class="header" class:touch data-pan-ignore {@attach dragHandle}>
  {@render leading?.()}
  <span class="actions" data-drag-ignore>
    <IconButton
      icon={sidebarShows ? PanelLeftClose : PanelLeft}
      label={sidebarShows ? 'Hide files' : 'Show files'}
      size="sm"
      active={sidebarShows}
      aria-expanded={sidebarShows}
      onclick={onToggleSidebar}
    />
    {#if canFit}
      <IconButton
        icon={fitted ? UnfoldHorizontal : FoldHorizontal}
        label={fitted ? 'Restore width' : 'Fit width'}
        size="sm"
        onclick={onFit}
      />
    {/if}
    {#if !touch}
      <IconButton icon={ArrowLeft} label="Back" size="sm" disabled={!canBack} onclick={onBack} />
      <IconButton
        icon={ArrowRight}
        label="Forward"
        size="sm"
        disabled={!canForward}
        onclick={onForward}
      />
    {/if}
  </span>
  <nav class="crumbs" aria-label="Path" {@attach scrollToEnd}>
    {#each crumbs as crumb, index (crumb.path)}
      {#if index > 0}<span class="separator" aria-hidden="true">/</span>{/if}
      {#if index === crumbs.length - 1}
        <span class="crumb current" aria-current="page">{crumb.name}</span>
      {:else}
        <button
          type="button"
          class="crumb"
          title="Show in the sidebar"
          onclick={() => {
            onRevealFolder(crumb.path);
          }}
        >
          {crumb.name}
        </button>
      {/if}
    {/each}
  </nav>
  <span class="actions" data-drag-ignore>
    <FileViewerMenu
      {touch}
      {canBack}
      {canForward}
      {onBack}
      {onForward}
      {markdown}
      {markdownSource}
      {onToggleSource}
      {onOpenInNewWindow}
      {canOpenInNewWindow}
      {downloadUrl}
    />
    {@render trailing?.()}
  </span>
</header>

<style>
  .header {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    height: var(--window-header-height);
    padding: 0 var(--space-1) 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
    user-select: none;
    -webkit-user-select: none;
  }

  .header.touch {
    --touch-min: 48px;
    /* The targets, plus the border. */
    height: calc(var(--touch-min) + 1px);
    padding: 0 var(--space-1);
  }

  .crumbs {
    display: flex;
    align-items: center;
    flex: 1;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
    font-size: var(--text-sm);
    white-space: nowrap;
  }

  .crumb {
    flex: none;
    padding: 2px var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font: inherit;
    cursor: pointer;
  }

  button.crumb:hover {
    background: var(--color-surface-hover);
    color: var(--color-ink);
  }

  .crumb.current {
    color: var(--color-ink);
    font-weight: var(--weight-medium);
    cursor: inherit;
  }

  .separator {
    flex: none;
    color: var(--color-ink-muted);
    opacity: 0.6;
  }

  .actions {
    display: inline-flex;
    flex: none;
  }
</style>
