<script lang="ts">
  import GripHorizontal from '@lucide/svelte/icons/grip-horizontal';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { NOTE_TEXT_MAX, type NoteColor } from '@modelboard/shared';
  import { focusOnMount } from '../../lib/actions/focus.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import type { WindowControls } from '../types.ts';

  interface Props {
    text: string;
    color: NoteColor;
    /** From the `BoardWindow` around the note. */
    controls: WindowControls;
    /** Focus the text as soon as the note mounts (a freshly created note). */
    autoFocus?: boolean;
    onTextChange: (text: string) => void;
    onTextCommit: () => void;
    onDelete: () => void;
  }

  let {
    text,
    color,
    controls,
    autoFocus = false,
    onTextChange,
    onTextCommit,
    onDelete,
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

<article
  class="note"
  class:dragging={controls.dragging}
  class:active={controls.active}
  style:--note-bg="var(--note-{color})"
  aria-label="Sticky note"
>
  <div class="grip" data-pan-ignore {@attach controls.dragHandle}>
    <button
      type="button"
      class="handle"
      aria-label="Move note (drag, or use the arrow keys)"
      onkeydown={onHandleKeydown}
    >
      <Icon icon={GripHorizontal} size={16} />
    </button>
    <span class="delete" data-drag-ignore>
      <IconButton icon={Trash} label="Delete note" size="sm" onclick={onDelete} />
    </span>
  </div>
  <textarea
    class="text"
    aria-label="Note text"
    placeholder="Type something…"
    maxlength={NOTE_TEXT_MAX}
    spellcheck="true"
    bind:value={() => text, onTextChange}
    onblur={onTextCommit}
    {@attach autoFocus && focusOnMount}></textarea>
</article>

<style>
  .note {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    border-radius: var(--radius-note);
    background: var(--note-bg, var(--note-yellow));
    color: var(--note-ink);
    box-shadow: var(--shadow-note);
    transition: box-shadow var(--duration-medium) var(--ease-out);
  }

  .note.active {
    box-shadow:
      0 0 0 1.5px var(--color-border-strong),
      var(--shadow-note);
  }

  .note.dragging {
    box-shadow: var(--shadow-note-lifted);
  }

  .grip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex: none;
    height: var(--note-grip-height);
    padding: 0 var(--space-1);
    border-radius: var(--radius-note) var(--radius-note) 0 0;
    background: var(--note-grip);
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .grip:hover {
    background: var(--note-grip-hover);
  }

  .dragging .grip {
    cursor: grabbing;
  }

  .handle {
    display: inline-grid;
    place-items: center;
    height: 100%;
    padding: 0 var(--space-1);
    border: 0;
    background: transparent;
    color: inherit;
    opacity: 0.45;
    cursor: inherit;
  }

  .delete {
    display: inline-flex;
    opacity: 0;
    transition: opacity var(--duration-fast) var(--ease-out);
  }

  .delete :global(.icon-button) {
    width: 22px;
    height: 22px;
    color: inherit;
  }

  .delete :global(.icon-button:hover) {
    background: var(--note-grip-hover);
  }

  .note:focus-within .delete,
  .note:hover .delete {
    opacity: 0.7;
  }

  @media (hover: none) {
    .delete {
      opacity: 0.7;
    }
  }

  .text {
    flex: 1;
    width: 100%;
    min-height: 0;
    padding: var(--space-2) var(--space-3) var(--space-3);
    border: 0;
    background: transparent;
    color: inherit;
    font-size: 1rem;
    line-height: 1.4;
    resize: none;
    outline: none;
  }

  .text::placeholder {
    color: currentColor;
    opacity: 0.4;
  }

  .note:has(.text:focus-visible) {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
</style>
