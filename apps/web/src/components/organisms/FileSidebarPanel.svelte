<script lang="ts">
  import { resizeEdge } from '../../lib/actions/resizeEdge.ts';
  import { changeMarks, NO_MARKS } from '../../lib/core/changeMarks.ts';
  import type { WorkspaceFilesActions, WorkspaceFilesData } from '../types.ts';
  import FileChanges from './FileChanges.svelte';
  import FileSidebarView from './FileSidebar.svelte';

  interface Props {
    files: WorkspaceFilesData;
    actions: WorkspaceFilesActions;
    /** The viewer's path. */
    path: string;
    /** The path is a folder. */
    isFolder: boolean;
    /** The open file's text, for In this file; null when it has none. */
    text: string | null;
    /** The search box's text, which the code pane marks. */
    query: string;
    caseSensitive: boolean;
    /** The path whose diff the pane shows; null for none. */
    diffShown: string | null;
    /** The sidebar is a drawer over the code. */
    drawer: boolean;
    /** The sidebar shows beside the code. */
    docked: boolean;
    shows: boolean;
    /** The docked sidebar's width. */
    width: number;
    /** The edge is being dragged. */
    resizing: boolean;
    onOpen: (path: string, line: number | null) => void;
    onLine: (line: number) => void;
    /** Shows a changed file's diff. */
    onOpenChange: (path: string) => void;
    onCloseDrawer: () => void;
    /** The edge was dragged to make the sidebar `width` wide. */
    onResize: (width: number) => void;
    /** The edge was let go; `resized` once it moved. */
    onResizeEnd: (resized: boolean) => void;
  }

  let {
    files,
    actions,
    path,
    isFolder,
    text,
    query = $bindable(),
    caseSensitive = $bindable(),
    diffShown,
    drawer,
    docked,
    shows,
    width,
    resizing,
    onOpen,
    onLine,
    onOpenChange,
    onCloseDrawer,
    onResize,
    onResizeEnd,
  }: Props = $props();

  let sidebarView = $state<{
    focusSearch: (section: 'line' | 'file') => void;
    reveal: (folder: string) => void;
  }>();
  let aside = $state<HTMLElement>();
  let changesCollapsed = $state(false);

  const changes = $derived(files.changes);
  const changeFiles = $derived(changes?.ok ? changes.files : []);
  const marks = $derived(changes?.ok ? changeMarks(changes.files) : NO_MARKS);

  export function focusSearch(section: 'line' | 'file'): void {
    sidebarView?.focusSearch(section);
  }

  export function reveal(folder: string): void {
    sidebarView?.reveal(folder);
  }

  /** Escape in the drawer closes it, once the search box has nothing left to clear. */
  function onEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !drawer || !shows || event.defaultPrevented) return;
    if (event.target instanceof Node && aside?.contains(event.target)) {
      event.preventDefault();
      onCloseDrawer();
    }
  }
</script>

{#snippet changesSection()}
  {#if changeFiles.length > 0}
    <FileChanges
      files={changeFiles}
      truncated={changes?.ok === true && changes.truncated}
      shown={diffShown}
      collapsed={changesCollapsed}
      onToggle={() => (changesCollapsed = !changesCollapsed)}
      onOpen={onOpenChange}
    />
  {/if}
{/snippet}

<svelte:window onkeydown={onEscape} />

<!-- Kept mounted while hidden, so the tree keeps its open folders. -->
<aside
  class="side"
  class:docked
  class:drawer
  class:hidden={!shows}
  style:width={docked ? `${String(width)}px` : undefined}
  aria-label="Files"
  bind:this={aside}
>
  <FileSidebarView
    bind:this={sidebarView}
    bind:query
    bind:caseSensitive
    {files}
    {actions}
    {path}
    {isFolder}
    {text}
    {onOpen}
    {onLine}
    {marks}
    sections={changesSection}
  />
</aside>
{#if docked}
  <div
    class="edge"
    class:resizing
    role="separator"
    aria-orientation="vertical"
    aria-label="Resize the sidebar"
    data-pan-ignore
    data-drag-ignore
    {@attach resizeEdge({
      width: () => width,
      onResize: (next) => {
        onResize(next);
      },
      onEnd: (resized) => {
        onResizeEnd(resized);
      },
    })}
  ></div>
{/if}
{#if drawer && shows}
  <button
    type="button"
    class="scrim"
    aria-label="Close the sidebar"
    data-pan-ignore
    data-drag-ignore
    onclick={onCloseDrawer}
  ></button>
{/if}

<style>
  .side {
    display: flex;
    flex: none;
    min-height: 0;
    border-right: 1px solid var(--color-border);
  }

  .side.hidden {
    display: none;
  }

  .side.drawer {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: 2;
    width: min(320px, 88%);
    box-shadow: var(--shadow-dialog);
  }

  .edge {
    flex: none;
    width: 8px;
    margin: 0 -4px;
    z-index: 1;
    cursor: ew-resize;
    touch-action: none;
  }

  .edge:hover,
  .edge.resizing {
    background: linear-gradient(var(--color-accent), var(--color-accent)) center / 2px 100%
      no-repeat;
  }

  .scrim {
    position: absolute;
    inset: 0;
    z-index: 1;
    padding: 0;
    border: 0;
    background: color-mix(in srgb, var(--color-ink) 18%, transparent);
    cursor: default;
  }
</style>
