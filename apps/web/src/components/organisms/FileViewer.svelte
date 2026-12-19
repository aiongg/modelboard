<script lang="ts">
  import {
    FILE_SIDEBAR_MIN_WIDTH,
    fileLanguage,
    type FileSelection,
    type FileSidebar,
  } from '@modelboard/shared';
  import { tick, untrack, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { onVisibility } from '../../lib/actions/visible.ts';
  import { pathCrumbs } from '../../lib/core/files.ts';
  import type { Quote } from '../../lib/core/quotes.ts';
  import { fitViewerWidth, longestLineColumns } from '../../lib/core/fitWidth.ts';
  import type { CodeMeasure } from '../../lib/core/fitWidth.ts';
  import {
    DOCK_MIN_WIDTH,
    diffFileDeleted,
    diffPane,
    sidebarLayout,
  } from '../../lib/core/fileViewer.ts';
  import {
    canStep,
    NO_VISITS,
    recordVisit,
    sameView,
    stepVisit,
    type FileVisit,
    type FileVisits,
  } from '../../lib/core/fileVisits.ts';
  import FileContentPane from '../molecules/FileContentPane.svelte';
  import FileDiffPane from '../molecules/FileDiffPane.svelte';
  import type { ProjectFilesActions, ProjectFilesData } from '../types.ts';
  import FileSidebarPanel from './FileSidebarPanel.svelte';
  import FileViewerHeader from './FileViewerHeader.svelte';

  interface Props {
    files: ProjectFilesData;
    actions: ProjectFilesActions;
    /** Relative to the project folder; `''` is the folder itself. */
    path: string;
    /** 1-based line to highlight. */
    line: number | null;
    /** Lines picked for an agent. */
    selection: FileSelection | null;
    onSelect: (selection: FileSelection | null) => void;
    /** The project folder's name, the first crumb. */
    rootName: string;
    /** Opens another file (at a line, or none) or folder in this viewer. */
    onNavigate: (path: string, line: number | null) => void;
    /** The saved sidebar width and whether it shows, for wide viewers. */
    sidebar: FileSidebar;
    onSidebar: (sidebar: FileSidebar) => void;
    /**
     * Makes the window wide enough for a viewer `target` px wide (it is now `viewer` px wide).
     * Absent where the viewer's width is not a window's, such as full screen: no button.
     */
    onFitWidth?: (target: number, viewer: number) => void;
    /** The most columns of code that fit width makes room for; null for no limit. */
    maxColumns?: number | null;
    /** Fit the width once, when the first text file has loaded (other content: skip). */
    fit?: boolean;
    /** The fit above has been done or skipped. */
    onFitDone?: () => void;
    /** Shows the file in a window of its own, beside this one. */
    onOpenInNewWindow?: (path: string, line: number | null) => void;
    /** Shows the working-tree diff of a file in a diff window of its own, beside this one. */
    onOpenDiffWindow?: (path: string) => void;
    /** Ctrl/Cmd+F and Ctrl/Cmd+P go to the sidebar's search (the active window, a full screen). */
    shortcuts: boolean;
    /** Full screen on a phone: 48 px targets in the header. */
    touch?: boolean;
    /** Before the path: a window's grip, a back button. */
    leading?: Snippet;
    /** After the actions: a close button. */
    trailing?: Snippet;
    /** Dragging the header moves the window around the viewer. */
    dragHandle?: Attachment<HTMLElement>;
    /** Quotes picked lines into the task's chat; absent: no Quote button. */
    onQuote?: ((quote: Quote) => void) | undefined;
  }

  let {
    files,
    actions,
    path,
    line,
    selection,
    onSelect,
    rootName,
    onNavigate,
    sidebar,
    onSidebar,
    onFitWidth,
    maxColumns = 100,
    fit = false,
    onFitDone,
    onOpenInNewWindow,
    onOpenDiffWindow,
    shortcuts,
    touch = false,
    leading,
    trailing,
    dragHandle,
    onQuote,
  }: Props = $props();

  /** How often an open file is checked for changes. */
  const POLL_MS = 3_000;

  let markdownSource = $state(false);
  let onScreen = $state(true);
  let pane = $state<{
    revealLine: (line: number) => void;
    measure: () => CodeMeasure | null;
  }>();
  let codeReady = $state(false);
  /** The viewer's width before the last fit width, to go back to. */
  let widthBefore = $state<number | null>(null);
  let sidebarPanel = $state<{
    focusSearch: (section: 'line' | 'file') => void;
    reveal: (folder: string) => void;
  }>();
  let width = $state(0);
  let drawerOpen = $state(false);
  /** The width while the sidebar's edge is dragged. */
  let dragWidth = $state<number | null>(null);
  let query = $state('');
  let caseSensitive = $state(false);
  /** The path whose diff shows in the pane instead of the file. */
  let diffPath = $state<string | null>(null);

  const file = $derived(files.file(path));
  const current = $derived(file.data);
  const error = $derived(file.error);
  const changes = $derived(files.changes);
  const diffActive = $derived(diffPath !== null && diffPath === path);
  const diffLoad = $derived(diffActive ? files.changeDiff(path) : null);
  const diffDetail = $derived(diffLoad?.data ?? null);
  const diffView = $derived(diffPane(diffDetail, diffLoad?.error ?? null));
  const diffDeleted = $derived(diffFileDeleted(diffDetail, changes, path));

  const layout = $derived(sidebarLayout({ viewerWidth: width, sidebar, drawerOpen, dragWidth }));
  // Primitives, so effects that read them run again only when they change.
  const narrow = $derived(layout.narrow);
  const docked = $derived(layout.docked);
  const sidebarShows = $derived(layout.shows);
  const sidebarWidth = $derived(layout.width);

  // The status is read when the window comes on screen and when the sidebar opens.
  $effect(() => {
    if (onScreen) untrack(actions.onNeedChanges);
  });
  $effect(() => {
    if (sidebarShows && onScreen) untrack(actions.onNeedChanges);
  });

  // A diff view reads its file's diff, and again each time the status is read.
  $effect(() => {
    if (!diffActive) return;
    const target = path;
    untrack(() => {
      actions.onLoadChangeDiff(target);
    });
  });
  $effect(() => {
    if (changes === null || !diffActive) return;
    const target = path;
    untrack(() => {
      actions.onLoadChangeDiff(target);
    });
  });

  // A new path is read afresh; what was read of it before shows meanwhile.
  $effect(() => {
    const target = path;
    markdownSource = false;
    untrack(() => {
      actions.onLoad(target);
    });
  });

  // A read dropped from memory is made again, once per path; after that the poll below does it.
  let reloaded: string | null = null;
  $effect(() => {
    if (file.data !== null || file.loading || file.error !== null || reloaded === path) return;
    const target = path;
    reloaded = target;
    untrack(() => {
      actions.onLoad(target);
    });
  });

  // While on screen, reads the file again when it changes on disk.
  $effect(() => {
    if (!onScreen) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible' || current?.kind === 'dir') return;
      actions.onCheck(path);
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  });

  const content = $derived(current?.kind === 'file' ? current.content : null);
  const language = $derived(fileLanguage(path));
  const isMarkdown = $derived(content?.kind === 'text' && language === 'markdown');
  const rendersMarkdown = $derived(isMarkdown && !markdownSource);
  const crumbs = $derived(pathCrumbs(path, rootName));

  const canFit = $derived(!!onFitWidth && content?.kind === 'text' && !rendersMarkdown);
  /** The viewer is wider or narrower than before the last fit width. */
  const fitted = $derived(widthBefore !== null && Math.abs(width - widthBefore) > 1);

  /** The viewer width that shows the file's code, or null while the editor is not laid out. */
  function fitTarget(): number | null {
    const measure = pane?.measure();
    if (!measure || content?.kind !== 'text') return null;
    return fitViewerWidth({
      measure,
      columns: longestLineColumns(content.text ?? '', measure.tabSize),
      maxColumns,
      sidebarWidth: sidebar.open ? Math.max(FILE_SIDEBAR_MIN_WIDTH, sidebar.width) : 0,
      dockMinWidth: DOCK_MIN_WIDTH,
    });
  }

  /** Fits the width to the code, or goes back to the width before. Returns false if not ready. */
  function toggleFit(): boolean {
    if (!onFitWidth) return true;
    if (fitted && widthBefore !== null) {
      onFitWidth(widthBefore, width);
      widthBefore = null;
      return true;
    }
    const target = fitTarget();
    if (target === null) return false;
    if (Math.abs(target - width) > 1) {
      widthBefore = width;
      onFitWidth(target, width);
    }
    return true;
  }

  // A new window fits once its first text file is laid out; anything else keeps its size.
  $effect(() => {
    if (!fit || !onFitDone) return;
    if (error !== null && !current) {
      onFitDone();
      return;
    }
    if (!current) return;
    if (!canFit) {
      if (current.kind === 'dir' || content) onFitDone();
      return;
    }
    if (!codeReady) return;
    // CodeMirror measures its font in its first frames.
    let frames = 0;
    let frame = 0;
    const tryFit = () => {
      frames++;
      if (frames > 2 && (fitTarget() !== null || frames > 30)) {
        untrack(() => {
          if (fitTarget() !== null) toggleFit();
          onFitDone();
        });
        return;
      }
      frame = requestAnimationFrame(tryFit);
    };
    frame = requestAnimationFrame(tryFit);
    return () => {
      cancelAnimationFrame(frame);
    };
  });

  // A folder has nothing to show but the tree.
  $effect(() => {
    if (current?.kind === 'dir' && narrow) untrack(() => (drawerOpen = true));
  });

  // Files and diffs visited in this viewer, for back and forward; not saved.
  let visits = $state.raw<FileVisits>(NO_VISITS);
  /** The visit a back or forward step is going to. */
  let stepping: FileVisit | null = null;

  $effect(() => {
    const visited: FileVisit = { path, line, diff: diffActive };
    untrack(() => {
      if (stepping && sameView(stepping, visited)) {
        stepping = null;
        return;
      }
      visits = recordVisit(visits, visited);
    });
  });

  function step(by: -1 | 1): void {
    const next = stepVisit(visits, by);
    if (!next) return;
    const { target } = next;
    visits = next.visits;
    stepping = sameView(target, { path, line, diff: diffActive }) ? null : target;
    diffPath = target.diff ? target.path : null;
    onNavigate(target.path, target.line);
  }

  async function showSidebar(): Promise<void> {
    if (narrow) drawerOpen = true;
    else if (!sidebar.open) onSidebar({ width: sidebar.width, open: true });
    await tick();
  }

  function toggleSidebar(): void {
    if (narrow) drawerOpen = !drawerOpen;
    else onSidebar({ width: sidebar.width, open: !sidebar.open });
  }

  function openFromSidebar(target: string, targetLine: number | null): void {
    if (narrow) drawerOpen = false;
    diffPath = null;
    onNavigate(target, targetLine);
  }

  /** Shows the diff of a changed file in the code pane. */
  function openChange(target: string): void {
    if (narrow) drawerOpen = false;
    diffPath = target;
    if (target !== path) onNavigate(target, null);
  }

  function goToLine(target: number): void {
    if (narrow) drawerOpen = false;
    markdownSource = true;
    diffPath = null;
    onNavigate(path, target);
    pane?.revealLine(target);
  }

  function revealFolder(folder: string): void {
    void showSidebar().then(() => sidebarPanel?.reveal(folder));
  }

  function onShortcut(event: KeyboardEvent): void {
    if (!shortcuts || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key !== 'f' && key !== 'p') return;
    event.preventDefault();
    void showSidebar().then(() => sidebarPanel?.focusSearch(key === 'f' ? 'line' : 'file'));
  }

  function resize(next: number): void {
    dragWidth = next;
  }

  function endResize(resized: boolean): void {
    if (resized) onSidebar({ width: Math.round(sidebarWidth), open: true });
    dragWidth = null;
  }

  function openInNewWindow(): void {
    onOpenInNewWindow?.(path, line);
  }

  function openDiffWindow(): void {
    onOpenDiffWindow?.(path);
  }
</script>

<!-- Capture: runs before the board's own Ctrl/Cmd+P, which then sees the key taken. -->
<svelte:window onkeydowncapture={onShortcut} />

<section
  class="viewer"
  bind:clientWidth={width}
  {@attach onVisibility((visible) => (onScreen = visible))}
>
  <FileViewerHeader
    {crumbs}
    {touch}
    {sidebarShows}
    onToggleSidebar={toggleSidebar}
    {canFit}
    {fitted}
    onFit={() => void toggleFit()}
    canBack={canStep(visits, -1)}
    canForward={canStep(visits, 1)}
    onBack={() => {
      step(-1);
    }}
    onForward={() => {
      step(1);
    }}
    onRevealFolder={revealFolder}
    markdown={isMarkdown}
    {markdownSource}
    onToggleSource={() => (markdownSource = !markdownSource)}
    onOpenInNewWindow={onOpenInNewWindow ? openInNewWindow : undefined}
    canOpenInNewWindow={current?.kind === 'file'}
    downloadUrl={current?.kind === 'file' ? files.downloadUrl(path) : null}
    {leading}
    {trailing}
    {dragHandle}
  />

  <div class="body" class:resizing={dragWidth !== null}>
    <FileSidebarPanel
      bind:this={sidebarPanel}
      bind:query
      bind:caseSensitive
      {files}
      {actions}
      {path}
      isFolder={current?.kind === 'dir'}
      text={content?.kind === 'text' ? (content.text ?? '') : null}
      diffShown={diffActive ? path : null}
      drawer={narrow}
      {docked}
      shows={sidebarShows}
      width={sidebarWidth}
      resizing={dragWidth !== null}
      onOpen={openFromSidebar}
      onLine={goToLine}
      onOpenChange={openChange}
      onCloseDrawer={() => {
        drawerOpen = false;
      }}
      onResize={resize}
      onResizeEnd={endResize}
    />

    <div class="pane">
      {#if diffActive}
        <FileDiffPane
          {path}
          view={diffView}
          deleted={diffDeleted}
          onShowFile={() => {
            diffPath = null;
          }}
          onOpenDiffWindow={onOpenDiffWindow ? openDiffWindow : undefined}
        />
      {:else}
        <FileContentPane
          bind:this={pane}
          {path}
          shown={current}
          {error}
          rawUrl={files.rawUrl(path)}
          {rendersMarkdown}
          {language}
          {line}
          {selection}
          {onSelect}
          {query}
          {caseSensitive}
          onReady={() => (codeReady = true)}
          {onQuote}
        />
      {/if}
    </div>
  </div>
</section>

<style>
  .viewer {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    background: var(--color-surface);
    color: var(--color-ink);
  }

  .body {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .body.resizing {
    cursor: ew-resize;
    user-select: none;
    -webkit-user-select: none;
  }

  .pane {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
</style>
