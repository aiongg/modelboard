<script lang="ts">
  import Bot from '@lucide/svelte/icons/bot';
  import X from '@lucide/svelte/icons/x';
  import type { AgentStatus, Effort } from '@modelboard/shared';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import AgentStatusDot from '../molecules/AgentStatusDot.svelte';
  import ModelEffortChip from '../molecules/ModelEffortChip.svelte';
  import type { WindowControls } from '../types.ts';

  interface Props {
    title: string;
    status: AgentStatus;
    /** Display name of the model. */
    model: string;
    effort: Effort;
    /** From the `BoardWindow` around the agent. */
    controls: WindowControls;
    onClose: () => void;
  }

  let { title, status, model, effort, controls, onClose }: Props = $props();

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

<section class="agent" class:dragging={controls.dragging} aria-label="Agent: {title}">
  <header class="header" data-pan-ignore {@attach controls.dragHandle}>
    <button
      type="button"
      class="handle"
      aria-label="Move agent window (drag, or use the arrow keys)"
      onkeydown={onHandleKeydown}
    >
      <Icon icon={Bot} size={16} />
    </button>
    <h2 class="title">{title}</h2>
    <AgentStatusDot {status} />
    <span class="meta">
      <ModelEffortChip {model} {effort} />
    </span>
    <span class="close" data-drag-ignore>
      <IconButton icon={X} label="Close agent window" size="sm" onclick={onClose} />
    </span>
  </header>
  <div class="body">
    <p class="placeholder">Chat arrives in the next phase</p>
  </div>
</section>

<style>
  .agent {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-window);
    background: var(--color-surface);
    box-shadow: var(--shadow-window);
    transition: box-shadow var(--duration-medium) var(--ease-out);
  }

  .agent.dragging {
    box-shadow: var(--shadow-dialog);
  }

  .header {
    display: flex;
    align-items: center;
    gap: var(--space-2);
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
    background: var(--color-accent-soft);
    color: var(--color-accent);
    cursor: inherit;
  }

  .title {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    display: inline-flex;
    flex: none;
    margin-left: auto;
  }

  .close {
    display: inline-flex;
    flex: none;
  }

  .body {
    display: grid;
    flex: 1;
    place-items: center;
    min-height: 0;
    padding: var(--space-4);
  }

  .placeholder {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
