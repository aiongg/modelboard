<script lang="ts">
  import type { FileSelection, FileSidebar } from '@modelboard/shared';
  import FileCode from '@lucide/svelte/icons/file-code';
  import X from '@lucide/svelte/icons/x';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import type { WindowControls, WorkspaceFilesActions, WorkspaceFilesData } from '../types.ts';
  import FileViewer from './FileViewer.svelte';
  import MaximizeButton from '../molecules/MaximizeButton.svelte';

  interface Props {
    files: WorkspaceFilesData;
    actions: WorkspaceFilesActions;
    path: string;
    line: number | null;
    selection: FileSelection | null;
    onSelect: (selection: FileSelection | null) => void;
    rootName: string;
    /** From the `BoardWindow` around the file. */
    controls: WindowControls;
    onNavigate: (path: string, line: number | null) => void;
    sidebar: FileSidebar;
    onSidebar: (sidebar: FileSidebar) => void;
    /** Absent where window sizes are fixed (slots on large screens): no fit width. */
    onFitWidth?: ((target: number, viewer: number) => void) | undefined;
    maxColumns: number | null;
    fit: boolean;
    onFitDone: () => void;
    onOpenInNewWindow: (path: string, line: number | null) => void;
    onOpenDiffWindow: (path: string) => void;
    onClose: () => void;
  }

  let {
    files,
    actions,
    path,
    line,
    selection,
    onSelect,
    rootName,
    controls,
    onNavigate,
    sidebar,
    onSidebar,
    onFitWidth,
    maxColumns,
    fit,
    onFitDone,
    onOpenInNewWindow,
    onOpenDiffWindow,
    onClose,
  }: Props = $props();

  const ARROWS: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };

  function onHandleKeydown(event: KeyboardEvent) {
    const move = ARROWS[event.key];
    if (!move) return;
    event.preventDefault();
    const step = event.shiftKey ? 4 : 1;
    controls.nudge(move[0] * step, move[1] * step);
  }
</script>

<section
  class="file"
  class:dragging={controls.dragging}
  class:active={controls.active}
  aria-label="File: {path || rootName}"
>
  <FileViewer
    {files}
    {actions}
    {path}
    {line}
    {selection}
    {onSelect}
    {rootName}
    {onNavigate}
    {sidebar}
    {onSidebar}
    {onFitWidth}
    {maxColumns}
    {fit}
    {onFitDone}
    {onOpenInNewWindow}
    {onOpenDiffWindow}
    shortcuts={controls.active}
    dragHandle={controls.dragHandle}
  >
    {#snippet leading()}
      <button
        type="button"
        class="handle"
        aria-label="Move file window (drag, or use the arrow keys)"
        onkeydown={onHandleKeydown}
      >
        <Icon icon={FileCode} size={16} />
      </button>
    {/snippet}
    {#snippet trailing()}
      <MaximizeButton maximize={controls.maximize} />
      <IconButton icon={X} label="Close file window" size="sm" onclick={onClose} />
    {/snippet}
  </FileViewer>
</section>

<style>
  .file {
    display: flex;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-window);
    background: var(--color-surface);
    box-shadow: var(--shadow-window);
    transition: box-shadow var(--duration-medium) var(--ease-out);
  }

  .file.active {
    box-shadow:
      0 0 0 1.5px var(--color-border-strong),
      var(--shadow-window);
  }

  .file.dragging {
    box-shadow: var(--shadow-dialog);
  }

  .file :global(.header) {
    cursor: grab;
    touch-action: none;
  }

  .file.dragging :global(.header) {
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
    background: var(--color-surface-active);
    color: inherit;
    cursor: inherit;
  }
</style>
