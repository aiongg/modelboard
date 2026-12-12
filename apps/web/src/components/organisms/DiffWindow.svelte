<script lang="ts">
  import FileDiff from '@lucide/svelte/icons/file-diff';
  import X from '@lucide/svelte/icons/x';
  import type { DiffData } from '@modelboard/shared';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import type { DiffWindowView, WindowControls } from '../types.ts';
  import DiffViewer from './DiffViewer.svelte';
  import MaximizeButton from '../molecules/MaximizeButton.svelte';

  interface Props {
    view: DiffWindowView;
    data: DiffData;
    onLoad: (data: DiffData) => void;
    /** From the `BoardWindow` around the diff. */
    controls: WindowControls;
    onChange: (change: Partial<DiffData>) => void;
    onOpenFile: (path: string) => void;
    onClose: () => void;
  }

  let { view, data, onLoad, controls, onChange, onOpenFile, onClose }: Props = $props();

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
  class="diff"
  class:dragging={controls.dragging}
  class:active={controls.active}
  aria-label="Diff"
>
  <DiffViewer {view} {data} {onLoad} {onChange} {onOpenFile} dragHandle={controls.dragHandle}>
    {#snippet leading()}
      <button
        type="button"
        class="handle"
        aria-label="Move diff window (drag, or use the arrow keys)"
        onkeydown={onHandleKeydown}
      >
        <Icon icon={FileDiff} size={16} />
      </button>
    {/snippet}
    {#snippet trailing()}
      <MaximizeButton maximize={controls.maximize} />
      <IconButton icon={X} label="Close diff window" size="sm" onclick={onClose} />
    {/snippet}
  </DiffViewer>
</section>

<style>
  .diff {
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

  .diff.active {
    box-shadow:
      0 0 0 1.5px var(--color-border-strong),
      var(--shadow-window);
  }

  .diff.dragging {
    box-shadow: var(--shadow-dialog);
  }

  .diff :global(.header) {
    cursor: grab;
    touch-action: none;
  }

  .diff.dragging :global(.header) {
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
