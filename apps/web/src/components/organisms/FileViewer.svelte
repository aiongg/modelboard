<script lang="ts">
  import AppWindow from '@lucide/svelte/icons/app-window';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import Code from '@lucide/svelte/icons/code';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import FoldHorizontal from '@lucide/svelte/icons/fold-horizontal';
  import Eye from '@lucide/svelte/icons/eye';
  import PanelLeft from '@lucide/svelte/icons/panel-left';
  import PanelLeftClose from '@lucide/svelte/icons/panel-left-close';
  import UnfoldHorizontal from '@lucide/svelte/icons/unfold-horizontal';
  import {
    FILE_SIDEBAR_MIN_WIDTH,
    FILE_TEXT_MAX_BYTES,
    fileLanguage,
    fileName,
    selectionRange,
    type DiffFileResponse,
    type DiffFilesResponse,
    type FileContent,
    type FileSelection,
    type FileSidebar,
  } from '@modelboard/shared';
  import { onDestroy, tick, untrack, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { onVisibility } from '../../lib/actions/visible.ts';
  import { formatBytes, pathCrumbs } from '../../lib/core/files.ts';
  import { fitViewerWidth, longestLineColumns } from '../../lib/core/fitWidth.ts';
  import type { CodeMeasure } from '../../lib/core/fitWidth.ts';
  import { changeMarks, NO_MARKS } from '../../lib/core/changeMarks.ts';
  import CodeView from '../atoms/CodeView.svelte';
  import DiffCodeView from '../atoms/DiffCodeView.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Markdown from '../atoms/Markdown.svelte';
  import Popover from '../atoms/Popover.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import type { FileSource } from '../types.ts';
  import FileChanges from './FileChanges.svelte';
  import FileSidebarView from './FileSidebar.svelte';

  interface Props {
    source: FileSource;
    /** Relative to the workspace folder; `''` is the folder itself. */
    path: string;
    /** 1-based line to highlight. */
    line: number | null;
    /** Lines picked for an agent. */
    selection: FileSelection | null;
    onSelect: (selection: FileSelection | null) => void;
    /** The workspace folder's name, the first crumb. */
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
  }

  let {
    source,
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
  }: Props = $props();

  /** How often an open file is checked for changes. */
  const POLL_MS = 3_000;
  /** The git status is fetched at most this often. */
  const CHANGES_MIN_GAP_MS = 2_000;
  /** Narrower viewers show the sidebar as a drawer over the code. */
  const DOCK_MIN_WIDTH = 640;
  /** The code keeps at least this much room beside a docked sidebar. */
  const CODE_MIN_WIDTH = 240;

  type Shown =
    | { kind: 'dir'; path: string; mtime: number }
    | { kind: 'file'; path: string; mtime: number; content: FileContent };

  let shown = $state<Shown | null>(null);
  let error = $state<string | null>(null);
  let markdownSource = $state(false);
  let onScreen = $state(true);
  let request = 0;
  let codeView = $state<{
    clearSelection: () => void;
    revealLine: (line: number) => void;
    measure: () => CodeMeasure | null;
  }>();
  let codeReady = $state(false);
  /** The viewer's width before the last fit width, to go back to. */
  let widthBefore = $state<number | null>(null);
  let sidebarView = $state<{
    focusSearch: (section: 'line' | 'file') => void;
    reveal: (folder: string) => void;
  }>();
  let width = $state(0);
  let drawerOpen = $state(false);
  /** The width while the sidebar's edge is dragged. */
  let dragWidth = $state<number | null>(null);
  let query = $state('');
  let caseSensitive = $state(false);
  let menuOpen = $state(false);
  let menuAnchor = $state<HTMLElement>();
  let aside = $state<HTMLElement>();

  /** The working tree's git changes; null until fetched. */
  let changes = $state<DiffFilesResponse | null>(null);
  let changesCollapsed = $state(false);
  let changesAt = 0;
  let changesTimer: ReturnType<typeof setTimeout> | undefined;
  /** The path whose diff shows in the pane instead of the file. */
  let diffPath = $state<string | null>(null);
  let diffDetail = $state<{ path: string; response: DiffFileResponse } | null>(null);
  let diffFailure = $state<string | null>(null);
  let diffRequest = 0;

  const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

  async function load(target: string): Promise<void> {
    const ticket = ++request;
    try {
      const stat = await source.stat(target);
      const next: Shown =
        stat.kind === 'dir'
          ? { kind: 'dir', path: target, mtime: stat.mtime }
          : {
              kind: 'file',
              path: target,
              mtime: stat.mtime,
              content: await source.read(target),
            };
      if (ticket !== request) return;
      shown = next;
      error = null;
    } catch (err) {
      if (ticket === request) error = message(err);
    }
  }

  /** Asks for the git status now, or once the last ask is `CHANGES_MIN_GAP_MS` old. */
  function requestChanges(): void {
    if (changesTimer !== undefined) return;
    const wait = changesAt + CHANGES_MIN_GAP_MS - Date.now();
    if (wait > 0) {
      changesTimer = setTimeout(() => {
        changesTimer = undefined;
        if (onScreen) requestChanges();
      }, wait);
      return;
    }
    changesAt = Date.now();
    source.changes().then(
      (loaded) => {
        changes = loaded;
        if (diffPath !== null && diffPath === path) void loadDiff(path);
      },
      () => undefined,
    );
  }

  async function loadDiff(target: string): Promise<void> {
    const ticket = ++diffRequest;
    try {
      const response = await source.changeDiff(target);
      if (ticket !== diffRequest) return;
      diffDetail = { path: target, response };
      diffFailure = null;
    } catch (err) {
      if (ticket === diffRequest) diffFailure = message(err);
    }
  }

  onDestroy(() => {
    clearTimeout(changesTimer);
  });

  // The status is read when the window comes on screen and when the sidebar opens.
  $effect(() => {
    if (onScreen) untrack(requestChanges);
  });
  $effect(() => {
    if (sidebarShows && onScreen) untrack(requestChanges);
  });

  // A diff view reads its file's diff; a new path or leaving the diff view drops the old one.
  $effect(() => {
    const target = diffPath !== null && diffPath === path ? path : null;
    diffFailure = null;
    if (target === null) {
      diffRequest++;
      diffDetail = null;
    } else untrack(() => void loadDiff(target));
  });

  // A new path starts over; the old view stays until the new one is there.
  $effect(() => {
    const target = path;
    markdownSource = false;
    error = null;
    void load(target);
  });

  // While on screen, reloads when the file changes on disk.
  $effect(() => {
    if (!onScreen) return;
    const timer = setInterval(() => {
      const current = shown;
      if (document.visibilityState !== 'visible' || current?.path !== path) return;
      if (current.kind !== 'file') return;
      const ticket = request;
      source.stat(current.path).then(
        (stat) => {
          if (ticket === request && stat.mtime !== current.mtime) {
            void load(current.path);
            requestChanges();
          }
        },
        () => undefined,
      );
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  });

  const current = $derived(shown?.path === path ? shown : null);
  const content = $derived(current?.kind === 'file' ? current.content : null);
  const language = $derived(fileLanguage(path));
  const isMarkdown = $derived(content?.kind === 'text' && language === 'markdown');
  const rendersMarkdown = $derived(isMarkdown && !markdownSource);
  const changeFiles = $derived(changes?.ok ? changes.files : []);
  const marks = $derived(changes?.ok ? changeMarks(changes.files) : NO_MARKS);
  const diffActive = $derived(diffPath !== null && diffPath === path);
  /** The shown diff's file is gone from the working tree, so there is no plain file to go back to. */
  const diffDeleted = $derived(
    diffDetail?.path === path && diffDetail.response.ok
      ? diffDetail.response.file.status === 'D'
      : changeFiles.find((f) => f.path === path)?.status === 'D',
  );
  const crumbs = $derived(pathCrumbs(path, rootName));
  const versioned = (url: string, mtime: number): string => `${url}&v=${String(mtime)}`;

  const narrow = $derived(width > 0 && width < DOCK_MIN_WIDTH);
  const docked = $derived(!narrow && sidebar.open);
  const sidebarShows = $derived(docked || (narrow && drawerOpen));
  const sidebarWidth = $derived(
    Math.max(FILE_SIDEBAR_MIN_WIDTH, Math.min(dragWidth ?? sidebar.width, width - CODE_MIN_WIDTH)),
  );

  const canFit = $derived(!!onFitWidth && content?.kind === 'text' && !rendersMarkdown);
  /** The viewer is wider or narrower than before the last fit width. */
  const fitted = $derived(widthBefore !== null && Math.abs(width - widthBefore) > 1);

  /** The viewer width that shows the file's code, or null while the editor is not laid out. */
  function fitTarget(): number | null {
    const measure = codeView?.measure();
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
  interface Visit {
    path: string;
    line: number | null;
    diff: boolean;
  }
  let history = $state<Visit[]>([]);
  let at = $state(-1);
  /** The visit a back or forward step is going to. */
  let stepping: Visit | null = null;

  $effect(() => {
    const visited: Visit = { path, line, diff: diffActive };
    untrack(() => {
      const target = stepping;
      if (target?.path === visited.path && target.diff === visited.diff) {
        stepping = null;
        return;
      }
      const last = history[at];
      if (last?.path === visited.path && last.diff === visited.diff) {
        history[at] = visited;
        return;
      }
      history = [...history.slice(0, at + 1), visited];
      at = history.length - 1;
    });
  });

  function step(by: -1 | 1): void {
    const target = history[at + by];
    if (!target) return;
    at += by;
    const same = target.path === path && target.diff === diffActive;
    stepping = same ? null : target;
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
    codeView?.revealLine(target);
  }

  async function revealFolder(folder: string): Promise<void> {
    await showSidebar();
    sidebarView?.reveal(folder);
  }

  /** Escape in the drawer closes it, once the search box has nothing left to clear. */
  function onEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !narrow || !drawerOpen || event.defaultPrevented) return;
    if (event.target instanceof Node && aside?.contains(event.target)) {
      event.preventDefault();
      drawerOpen = false;
    }
  }

  function onShortcut(event: KeyboardEvent): void {
    if (!shortcuts || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key !== 'f' && key !== 'p') return;
    event.preventDefault();
    void showSidebar().then(() => sidebarView?.focusSearch(key === 'f' ? 'line' : 'file'));
  }

  /** Dragging the sidebar's right edge resizes it; the width is saved on release. */
  const resizeEdge: Attachment<HTMLElement> = (node) => {
    let start: { x: number; width: number; scale: number } | null = null;
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      node.setPointerCapture(event.pointerId);
      const box = node.parentElement;
      // The board may be zoomed: screen pixels per viewer pixel.
      const scale = box ? box.getBoundingClientRect().width / box.offsetWidth || 1 : 1;
      start = { x: event.clientX, width: sidebarWidth, scale };
    };
    const onMove = (event: PointerEvent) => {
      if (!start) return;
      dragWidth = start.width + (event.clientX - start.x) / start.scale;
    };
    const onUp = () => {
      if (!start) return;
      start = null;
      if (dragWidth !== null) onSidebar({ width: Math.round(sidebarWidth), open: true });
      dragWidth = null;
    };
    node.addEventListener('pointerdown', onDown);
    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', onUp);
    node.addEventListener('pointercancel', onUp);
    return () => {
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', onUp);
      node.removeEventListener('pointercancel', onUp);
    };
  };

  /** Keeps the end of a long path in view. */
  const scrollToEnd: Attachment<HTMLElement> = (node) => {
    // Reads `crumbs`, so it runs again when the path changes.
    if (crumbs.length > 0) node.scrollLeft = node.scrollWidth;
  };

  function choose(action: () => void): void {
    menuOpen = false;
    action();
  }
</script>

{#snippet changesSection()}
  {#if changeFiles.length > 0}
    <FileChanges
      files={changeFiles}
      truncated={changes?.ok === true && changes.truncated}
      shown={diffActive ? path : null}
      collapsed={changesCollapsed}
      onToggle={() => (changesCollapsed = !changesCollapsed)}
      onOpen={openChange}
    />
  {/if}
{/snippet}

<!-- Capture: runs before the board's own Ctrl/Cmd+P, which then sees the key taken. -->
<svelte:window onkeydowncapture={onShortcut} onkeydown={onEscape} />

<section
  class="viewer"
  class:touch
  bind:clientWidth={width}
  {@attach onVisibility((visible) => (onScreen = visible))}
>
  <header class="header" data-pan-ignore {@attach dragHandle}>
    {@render leading?.()}
    <span class="actions" data-drag-ignore>
      <IconButton
        icon={sidebarShows ? PanelLeftClose : PanelLeft}
        label={sidebarShows ? 'Hide files' : 'Show files'}
        size="sm"
        active={sidebarShows}
        aria-expanded={sidebarShows}
        onclick={toggleSidebar}
      />
      {#if canFit}
        <IconButton
          icon={fitted ? UnfoldHorizontal : FoldHorizontal}
          label={fitted ? 'Restore width' : 'Fit width'}
          size="sm"
          onclick={() => void toggleFit()}
        />
      {/if}
      {#if !touch}
        <IconButton
          icon={ArrowLeft}
          label="Back"
          size="sm"
          disabled={at <= 0}
          onclick={() => {
            step(-1);
          }}
        />
        <IconButton
          icon={ArrowRight}
          label="Forward"
          size="sm"
          disabled={at >= history.length - 1}
          onclick={() => {
            step(1);
          }}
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
            onclick={() => void revealFolder(crumb.path)}
          >
            {crumb.name}
          </button>
        {/if}
      {/each}
    </nav>
    <span class="actions" data-drag-ignore>
      <span class="menu-anchor" bind:this={menuAnchor}>
        <IconButton
          icon={Ellipsis}
          label="More"
          size="sm"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onclick={() => {
            menuOpen = !menuOpen;
          }}
        />
        <Popover
          open={menuOpen}
          anchor={menuAnchor}
          align="end"
          width="220px"
          label="File actions"
          onClose={() => {
            menuOpen = false;
          }}
        >
          <div class="menu" role="menu" aria-label="File actions">
            {#if touch}
              <button
                type="button"
                class="item"
                role="menuitem"
                disabled={at <= 0}
                onclick={() => {
                  choose(() => {
                    step(-1);
                  });
                }}
              >
                <Icon icon={ArrowLeft} size={16} /> Previous file
              </button>
              <button
                type="button"
                class="item"
                role="menuitem"
                disabled={at >= history.length - 1}
                onclick={() => {
                  choose(() => {
                    step(1);
                  });
                }}
              >
                <Icon icon={ArrowRight} size={16} /> Next file
              </button>
            {/if}
            {#if isMarkdown}
              <button
                type="button"
                class="item"
                role="menuitem"
                onclick={() => {
                  choose(() => (markdownSource = !markdownSource));
                }}
              >
                <Icon icon={markdownSource ? Eye : Code} size={16} />
                {markdownSource ? 'Show rendered' : 'Show source'}
              </button>
            {/if}
            {#if onOpenInNewWindow}
              <button
                type="button"
                class="item"
                role="menuitem"
                disabled={current?.kind !== 'file'}
                onclick={() => {
                  choose(() => {
                    onOpenInNewWindow(path, line);
                  });
                }}
              >
                <Icon icon={AppWindow} size={16} /> Open in new window
              </button>
            {/if}
            {#if !touch && !isMarkdown && !onOpenInNewWindow}
              <p class="item none">No actions for this file</p>
            {/if}
          </div>
        </Popover>
      </span>
      {@render trailing?.()}
    </span>
  </header>

  <div class="body" class:resizing={dragWidth !== null}>
    <!-- Kept mounted while hidden, so the tree keeps its open folders. -->
    <aside
      class="side"
      class:docked
      class:drawer={narrow}
      class:hidden={!sidebarShows}
      style:width={docked ? `${String(sidebarWidth)}px` : undefined}
      aria-label="Files"
      bind:this={aside}
    >
      <FileSidebarView
        bind:this={sidebarView}
        bind:query
        bind:caseSensitive
        {source}
        {path}
        isFolder={current?.kind === 'dir'}
        text={content?.kind === 'text' ? (content.text ?? '') : null}
        onOpen={openFromSidebar}
        onLine={goToLine}
        {marks}
        sections={changesSection}
      />
    </aside>
    {#if docked}
      <div
        class="edge"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the sidebar"
        data-pan-ignore
        data-drag-ignore
        {@attach resizeEdge}
      ></div>
    {/if}
    {#if narrow && drawerOpen}
      <button
        type="button"
        class="scrim"
        aria-label="Close the sidebar"
        data-pan-ignore
        data-drag-ignore
        onclick={() => {
          drawerOpen = false;
        }}
      ></button>
    {/if}

    <div class="pane">
      {#if diffActive}
        <div class="diff-bar" data-pan-ignore data-drag-ignore>
          <span class="diff-title">Changes in {fileName(path)}</span>
          {#if !diffDeleted}
            <button
              type="button"
              onclick={() => {
                diffPath = null;
              }}
            >
              Show file
            </button>
          {/if}
          {#if onOpenDiffWindow}
            <button
              type="button"
              onclick={() => {
                onOpenDiffWindow(path);
              }}
            >
              Open diff window
            </button>
          {/if}
        </div>
        {#if diffDetail?.response.ok === true}
          {@const detail = diffDetail.response}
          {#if detail.original.binary || detail.modified.binary}
            <p class="notice">Binary file, no text diff</p>
          {:else if detail.original.tooLarge || detail.modified.tooLarge}
            <p class="notice">This file is too large to show its diff</p>
          {:else}
            <div class="code">
              <DiffCodeView
                original={detail.original.text ?? ''}
                modified={detail.modified.text ?? ''}
                language={detail.language}
              />
            </div>
          {/if}
        {:else if diffDetail?.response.ok === false}
          <p class="notice">{diffDetail.response.message}</p>
        {:else if diffFailure !== null}
          <p class="notice">{diffFailure}</p>
        {:else}
          <span class="notice"><Spinner /></span>
        {/if}
      {:else if error !== null && !current}
        <p class="notice">{error}</p>
      {:else if !current}
        <span class="notice"><Spinner /></span>
      {:else if current.kind === 'dir'}
        <p class="notice">Pick a file</p>
      {:else if content}
        {#if content.truncated}
          <p class="banner">
            Showing the first {formatBytes(FILE_TEXT_MAX_BYTES)} of {formatBytes(content.size)}
          </p>
        {/if}
        {#if content.kind === 'text' && rendersMarkdown}
          <div class="document" data-scroll-region data-pan-ignore data-drag-ignore>
            <Markdown source={content.text ?? ''} />
          </div>
        {:else if content.kind === 'text'}
          <div class="code">
            <CodeView
              bind:this={codeView}
              text={content.text ?? ''}
              {language}
              {line}
              {selection}
              {onSelect}
              {query}
              {caseSensitive}
              onReady={() => (codeReady = true)}
            />
          </div>
          {#if selection}
            <div class="selection-bar">
              <span>
                {selection.from === selection.to ? 'Line' : 'Lines'}
                {selectionRange(selection).replace('-', '–')} selected
              </span>
              <button type="button" onclick={() => codeView?.clearSelection()}>Clear</button>
            </div>
          {/if}
        {:else if content.kind === 'image'}
          <div class="media" data-scroll-region data-pan-ignore data-drag-ignore>
            <img src={versioned(source.rawUrl(path), content.mtime)} alt={path} />
          </div>
        {:else if content.kind === 'pdf'}
          <iframe
            class="pdf"
            title={path}
            src={versioned(source.rawUrl(path), content.mtime)}
            data-pan-ignore
            data-drag-ignore
          ></iframe>
          <a class="banner" href={source.rawUrl(path)} target="_blank" rel="noopener">
            Open the PDF in a new tab
          </a>
        {:else}
          <p class="notice">Binary file, {formatBytes(content.size)}</p>
        {/if}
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

  .viewer.touch .header {
    --touch-min: 48px;
    /* The targets, plus the border. */
    height: calc(var(--touch-min) + 1px);
    padding: 0 var(--space-1);
  }

  .menu-anchor {
    position: relative;
    display: inline-flex;
  }

  .menu {
    display: flex;
    flex-direction: column;
    padding: var(--space-1);
  }

  .item {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: max(var(--control-size-sm), var(--touch-min, 0px));
    margin: 0;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .item:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }

  .item:disabled,
  .item.none {
    color: var(--color-ink-muted);
    cursor: default;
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
  .resizing .edge {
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

  .pane {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  .selection-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    flex: none;
    padding: var(--space-1) var(--space-3);
    border-top: 1px solid var(--color-border);
    background: var(--color-accent-soft);
    font-size: var(--text-sm);
  }

  .selection-bar button {
    min-height: 32px;
    padding: 0 var(--space-3);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: inherit;
    font: inherit;
  }

  .diff-bar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex: none;
    padding: var(--space-1) var(--space-3);
    border-bottom: 1px solid var(--color-border);
    background: var(--color-surface);
    font-size: var(--text-sm);
  }

  .diff-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .diff-bar button {
    flex: none;
    min-height: max(28px, var(--touch-min, 0px));
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: inherit;
    font: inherit;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .code,
  .document,
  .media,
  .pdf {
    flex: 1;
    min-height: 0;
  }

  .document,
  .media {
    overflow: auto;
    overscroll-behavior: contain;
    touch-action: pan-x pan-y;
  }

  .document {
    padding: var(--space-4) 20px;
    font-size: var(--text-md);
  }

  .media {
    display: grid;
    place-items: center;
    padding: var(--space-2);
  }

  /* At board size, whatever scale the window lays out its UI at: it grows as the board zooms. */
  .media img {
    zoom: calc(1 / var(--ui-scale, 1));
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }

  .pdf {
    width: 100%;
    border: 0;
  }

  .banner {
    flex: none;
    margin: 0;
    padding: var(--space-1) var(--space-3);
    background: var(--color-surface-hover);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .notice {
    display: grid;
    flex: 1;
    place-items: center;
    margin: 0;
    padding: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    text-align: center;
  }
</style>
